//! L'onde d'un son, pour sa vignette dans les Archives : un son n'a pas d'image, son onde en tient lieu. Lue dans son
//! WAV par le serveur (jamais l'original dans la page) : `compte` niveaux de 0 à 1, le point le plus fort de chaque
//! part du son rapporté au plus fort de tous. PCM de 8, 16, 24 ou 32 bits et flottants de 32 bits, comme le moteur
//! les écrit, ses autres morceaux (la fiche d'Axolithe) laissés de côté ; rien pour tout le reste. Au plus
//! `ECHANTILLONS` points sont lus dans un long son : un aperçu, lu en quelques millisecondes.

/// Les niveaux d'une vignette.
pub const NIVEAUX: usize = 40;
const ECHANTILLONS: usize = 240_000;

fn u16_le(octets: &[u8], a: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*octets.get(a)?, *octets.get(a + 1)?]))
}
fn u32_le(octets: &[u8], a: usize) -> Option<u32> {
    Some(u32::from_le_bytes(octets.get(a..a + 4)?.try_into().ok()?))
}

#[derive(Clone, Copy)]
enum Lecture {
    Flottant32,
    Entier8,
    Entier16,
    Entier24,
    Entier32,
}

impl Lecture {
    fn lire(self, octets: &[u8], a: usize) -> f64 {
        match self {
            Lecture::Flottant32 => f64::from(f32::from_le_bytes([
                octets[a],
                octets[a + 1],
                octets[a + 2],
                octets[a + 3],
            ])),
            Lecture::Entier8 => (f64::from(octets[a]) - 128.0) / 128.0,
            Lecture::Entier16 => f64::from(i16::from_le_bytes([octets[a], octets[a + 1]])) / 32768.0,
            Lecture::Entier24 => {
                let valeur = i32::from_le_bytes([0, octets[a], octets[a + 1], octets[a + 2]]) >> 8;
                f64::from(valeur) / 8_388_608.0
            }
            Lecture::Entier32 => {
                f64::from(i32::from_le_bytes([
                    octets[a],
                    octets[a + 1],
                    octets[a + 2],
                    octets[a + 3],
                ])) / 2_147_483_648.0
            }
        }
    }
}

/// Les niveaux d'un WAV, ou rien s'il n'en est pas un qu'Axolithe sait lire.
pub fn niveaux(octets: &[u8], compte: usize) -> Option<Vec<f64>> {
    if octets.len() < 44 || &octets[0..4] != b"RIFF" || &octets[8..12] != b"WAVE" {
        return None;
    }
    let mut format = None;
    let mut donnees = None;
    let mut a = 12usize;
    while a + 8 <= octets.len() {
        let id = &octets[a..a + 4];
        let taille = u32_le(octets, a + 4)? as usize;
        let corps = a + 8;
        if id == b"fmt " && taille >= 16 && corps + 16 <= octets.len() {
            let mut etiquette = u16_le(octets, corps)?;
            // WAVE_FORMAT_EXTENSIBLE : son sous-format dit PCM (1) ou flottants (3).
            if etiquette == 0xfffe && taille >= 26 && corps + 26 <= octets.len() {
                etiquette = u16_le(octets, corps + 24)?;
            }
            format = Some((etiquette, u16_le(octets, corps + 2)?, u16_le(octets, corps + 14)?));
        } else if id == b"data" {
            donnees = Some((corps, octets.len().min(corps.saturating_add(taille))));
        }
        if format.is_some() && donnees.is_some() {
            break;
        }
        a = corps.saturating_add(taille).saturating_add(taille % 2);
    }
    let ((etiquette, canaux, bits), (debut, fin)) = (format?, donnees?);
    if canaux == 0 {
        return None;
    }
    let lecture = match (etiquette, bits) {
        (3, 32) => Lecture::Flottant32,
        (1, 8) => Lecture::Entier8,
        (1, 16) => Lecture::Entier16,
        (1, 24) => Lecture::Entier24,
        (1, 32) => Lecture::Entier32,
        _ => return None,
    };
    let largeur = usize::from(bits / 8);
    let image = largeur * usize::from(canaux);
    let images = fin.saturating_sub(debut) / image;
    if images < 1 {
        return None;
    }
    let parts = compte.clamp(1, images);
    let pas = (images / ECHANTILLONS).max(1);
    let mut pics = vec![0f64; parts];
    for (part, pic) in pics.iter_mut().enumerate() {
        let de = images * part / parts;
        let jusqua = images * (part + 1) / parts;
        let mut plus_fort = 0f64;
        let mut position = de;
        while position < jusqua {
            for canal in 0..usize::from(canaux) {
                let valeur = lecture.lire(octets, debut + position * image + canal * largeur).abs();
                if valeur > plus_fort {
                    plus_fort = valeur;
                }
            }
            position += pas;
        }
        *pic = if plus_fort.is_finite() { plus_fort } else { 0.0 };
    }
    let le_plus_fort = pics.iter().copied().fold(0f64, f64::max);
    Some(
        pics.iter()
            .map(|pic| {
                if le_plus_fort > 0.0 {
                    (pic / le_plus_fort * 100.0).round() / 100.0
                } else {
                    0.0
                }
            })
            .collect(),
    )
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Un WAV comme le moteur l'écrit : `echantillons` de -1 à 1, les mêmes dans chaque canal.
    fn wav(canaux: u16, bits: u16, flottant: bool, echantillons: &[f64], extra: Option<&[u8]>) -> Vec<u8> {
        let largeur = usize::from(bits / 8);
        let mut donnees = Vec::new();
        for valeur in echantillons {
            for _ in 0..canaux {
                match (flottant, bits) {
                    (true, _) => donnees.extend_from_slice(&(*valeur as f32).to_le_bytes()),
                    (false, 16) => donnees.extend_from_slice(&((valeur * 32767.0).round() as i16).to_le_bytes()),
                    (false, 24) => {
                        donnees.extend_from_slice(&((valeur * 8_388_607.0).round() as i32).to_le_bytes()[..3])
                    }
                    (false, _) => donnees.push(((valeur * 127.0).round() + 128.0) as u8),
                }
            }
        }
        let mut corps = Vec::new();
        if let Some(extra) = extra {
            corps.extend_from_slice(b"mdix");
            corps.extend_from_slice(&(extra.len() as u32).to_le_bytes());
            corps.extend_from_slice(extra);
            if extra.len() % 2 == 1 {
                corps.push(0);
            }
        }
        corps.extend_from_slice(b"fmt ");
        corps.extend_from_slice(&16u32.to_le_bytes());
        corps.extend_from_slice(&(if flottant { 3u16 } else { 1 }).to_le_bytes());
        corps.extend_from_slice(&canaux.to_le_bytes());
        corps.extend_from_slice(&8000u32.to_le_bytes());
        corps.extend_from_slice(&(8000 * u32::from(canaux) * largeur as u32).to_le_bytes());
        corps.extend_from_slice(&(canaux * largeur as u16).to_le_bytes());
        corps.extend_from_slice(&bits.to_le_bytes());
        corps.extend_from_slice(b"data");
        corps.extend_from_slice(&(donnees.len() as u32).to_le_bytes());
        corps.extend(donnees);
        let mut octets = b"RIFF".to_vec();
        octets.extend_from_slice(&(corps.len() as u32 + 4).to_le_bytes());
        octets.extend_from_slice(b"WAVE");
        octets.extend(corps);
        octets
    }

    #[test]
    fn l_onde_d_un_son_dans_chaque_wav_du_moteur() {
        let croissant: Vec<f64> = (0..4000).map(|a| (a as f64 / 4000.0) * (a as f64).sin()).collect();
        let voulu = vec![0.12, 0.25, 0.38, 0.5, 0.63, 0.75, 0.88, 1.0];
        assert_eq!(niveaux(&wav(1, 16, false, &croissant, None), 8), Some(voulu.clone()));
        assert_eq!(niveaux(&wav(2, 32, true, &croissant, None), 8), Some(voulu.clone()));
        assert_eq!(
            niveaux(&wav(1, 24, false, &croissant, Some(b"{\"axolithe\":1}")), 8),
            Some(voulu)
        );
        assert_eq!(niveaux(&wav(1, 8, false, &croissant, None), 8).unwrap().len(), 8);
        assert_eq!(
            niveaux(&wav(1, 16, false, &croissant, None), NIVEAUX).unwrap().len(),
            NIVEAUX
        );
        assert_eq!(niveaux(&wav(1, 16, false, &[0.0; 100], None), 4), Some(vec![0.0; 4]));
        assert_eq!(
            niveaux(
                b"pas un son, mais assez long pour en avoir la taille, et plus encore",
                8
            ),
            None
        );
        assert_eq!(niveaux(&wav(1, 16, false, &[], None), NIVEAUX), None);
    }
}
