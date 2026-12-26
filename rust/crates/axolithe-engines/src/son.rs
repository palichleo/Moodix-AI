//! Ce qu'un son est et combien de temps il dure : le WAV de la dictée (lib/dictation.mjs `wavSeconds`), et les WAV
//! et MP3 que la voix reçoit ou rend (lib/voice.mjs `soundInfo`).

use axolithe_core::{Code, Probleme};

/// Le genre d'un son lisible.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genre {
    Wav,
    Mp3,
}

impl Genre {
    pub fn extension(self) -> &'static str {
        match self {
            Genre::Wav => "wav",
            Genre::Mp3 => "mp3",
        }
    }
}

fn u16_le(octets: &[u8], position: usize) -> Option<u16> {
    Some(u16::from_le_bytes(octets.get(position..position + 2)?.try_into().ok()?))
}

fn u32_le(octets: &[u8], position: usize) -> Option<u32> {
    Some(u32::from_le_bytes(octets.get(position..position + 4)?.try_into().ok()?))
}

/// Les morceaux d'un WAV (`RIFF…WAVE`) : chacun avec son nom, sa taille annoncée et où son contenu commence.
fn morceaux(octets: &[u8]) -> Option<impl Iterator<Item = (&[u8], u32, usize)>> {
    if octets.len() < 12 || &octets[0..4] != b"RIFF" || &octets[8..12] != b"WAVE" {
        return None;
    }
    let mut position = 12usize;
    Some(std::iter::from_fn(move || {
        if position + 8 > octets.len() {
            return None;
        }
        let nom = &octets[position..position + 4];
        let taille = u32_le(octets, position + 4)?;
        let contenu = position + 8;
        position = contenu
            .saturating_add(taille as usize)
            .saturating_add(taille as usize % 2);
        Some((nom, taille, contenu))
    }))
}

/// La durée d'un WAV de la dictée, une fois vérifié qu'il est ce que la page envoie : PCM 16 bits, mono, 16 kHz.
pub fn secondes_dictee(octets: &[u8]) -> Result<f64, Probleme> {
    const DEBIT: u32 = 16000;
    let faux = || Probleme::new(Code::DicteeSonInvalide);
    let mut format: Option<(u16, u16, u32, u16)> = None;
    for (nom, taille, contenu) in morceaux(octets).ok_or_else(faux)? {
        if nom == b"fmt " && taille >= 16 && contenu + 16 <= octets.len() {
            format = Some((
                u16_le(octets, contenu).unwrap_or(0),
                u16_le(octets, contenu + 2).unwrap_or(0),
                u32_le(octets, contenu + 4).unwrap_or(0),
                u16_le(octets, contenu + 14).unwrap_or(0),
            ));
        } else if nom == b"data" {
            if format != Some((1, 1, DEBIT, 16)) {
                return Err(faux());
            }
            let donnees = (taille as usize).min(octets.len() - contenu);
            return Ok(donnees as f64 / f64::from(DEBIT * 2));
        }
    }
    Err(faux())
}

/// Les débits (kbit/s) et les fréquences par version de MPEG, pour la durée d'un MP3.
const DEBITS_1: [u32; 15] = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const DEBITS_2: [u32; 15] = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

fn frequence(version: u8, rang: u8) -> Option<u32> {
    let table: [u32; 3] = match version {
        3 => [44100, 48000, 32000],
        2 => [22050, 24000, 16000],
        0 => [11025, 12000, 8000],
        _ => return None,
    };
    table.get(usize::from(rang)).copied()
}

/// La trame de MPEG audio couche III à `position` : sa durée et sa longueur.
fn trame(octets: &[u8], position: usize) -> Option<(f64, usize)> {
    let tete = octets.get(position..position + 4)?;
    if tete[0] != 0xff || tete[1] & 0xe0 != 0xe0 {
        return None;
    }
    let version = (tete[1] >> 3) & 3;
    let couche = (tete[1] >> 1) & 3;
    let debits = if version == 3 { &DEBITS_1 } else { &DEBITS_2 };
    let debit = *debits.get(usize::from(tete[2] >> 4))?;
    let frequence = frequence(version, (tete[2] >> 2) & 3)?;
    let bourrage = usize::from((tete[2] >> 1) & 1);
    if version == 1 || couche != 1 || debit == 0 {
        return None;
    }
    let echantillons: u32 = if version == 3 { 1152 } else { 576 };
    let longueur = ((u64::from(echantillons) / 8 * u64::from(debit) * 1000) / u64::from(frequence)) as usize + bourrage;
    Some((f64::from(echantillons) / f64::from(frequence), longueur))
}

/// La durée d'un MP3, trame par trame ; 0 sans trame. Une trame compte quand elle est enchaînée à une autre (la
/// suivante, ou celle d'avant, commence où elle doit) ou finit le fichier : tout fichier a des octets épars qui
/// ressemblent à une tête de trame, et 5 Mo de bruit se lisaient comme 12 s de son.
fn secondes_mp3(octets: &[u8]) -> f64 {
    let mut position = 0usize;
    if octets.len() > 10 && &octets[0..3] == b"ID3" {
        position = 10
            + ((usize::from(octets[6] & 0x7f)) << 21)
            + ((usize::from(octets[7] & 0x7f)) << 14)
            + ((usize::from(octets[8] & 0x7f)) << 7)
            + usize::from(octets[9] & 0x7f);
    }
    let (mut secondes, mut enchainee) = (0.0, false);
    while position + 4 <= octets.len() {
        let lue = trame(octets, position);
        let suivante = lue.map_or(0, |(_, longueur)| position + longueur);
        match lue {
            Some((duree, _)) if enchainee || suivante >= octets.len() || trame(octets, suivante).is_some() => {
                secondes += duree;
                position = suivante;
                enchainee = true;
            }
            Some(_) | None => {
                enchainee = false;
                position += 1;
            }
        }
    }
    secondes
}

/// Ce qu'est un son et combien il dure : un WAV de tout format PCM ou flottant, un MP3 ; le reste est refusé (415).
pub fn son(octets: &[u8]) -> Result<(Genre, f64), Probleme> {
    if let Some(liste) = morceaux(octets) {
        let mut debit = 0u32;
        for (nom, taille, contenu) in liste {
            if nom == b"fmt " && taille >= 16 && contenu + 16 <= octets.len() {
                debit = u32_le(octets, contenu + 8).unwrap_or(0);
            } else if nom == b"data" && debit > 0 {
                let donnees = (taille as usize).min(octets.len() - contenu);
                return Ok((Genre::Wav, donnees as f64 / f64::from(debit)));
            }
        }
    } else {
        let secondes = secondes_mp3(octets);
        if secondes > 0.0 {
            return Ok((Genre::Mp3, secondes));
        }
    }
    Err(Probleme::new(Code::VoixSonIllisible))
}

/// Un WAV PCM 16 bits mono de ces échantillons.
pub fn wav(debit: u32, son: &[i16]) -> Vec<u8> {
    // L'en-tête d'un WAV vide, ses deux tailles redites.
    let mut octets = wav_de_silence(debit, 0.0);
    let donnees = son.len() as u32 * 2;
    octets[4..8].copy_from_slice(&(36 + donnees).to_le_bytes());
    octets[40..44].copy_from_slice(&donnees.to_le_bytes());
    octets.extend(son.iter().flat_map(|valeur| valeur.to_le_bytes()));
    octets
}

/// Un WAV PCM 16 bits mono de `secondes` de silence (les essais, et le faux moteur de la voix).
pub fn wav_de_silence(debit: u32, secondes: f64) -> Vec<u8> {
    let donnees = ((secondes * f64::from(debit)).round() as u32) * 2;
    let mut octets = Vec::with_capacity(44 + donnees as usize);
    octets.extend_from_slice(b"RIFF");
    octets.extend((36 + donnees).to_le_bytes());
    octets.extend_from_slice(b"WAVEfmt ");
    octets.extend(16u32.to_le_bytes());
    octets.extend(1u16.to_le_bytes());
    octets.extend(1u16.to_le_bytes());
    octets.extend(debit.to_le_bytes());
    octets.extend((debit * 2).to_le_bytes());
    octets.extend(2u16.to_le_bytes());
    octets.extend(16u16.to_le_bytes());
    octets.extend_from_slice(b"data");
    octets.extend(donnees.to_le_bytes());
    octets.resize(44 + donnees as usize, 0);
    octets
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_wav_de_la_dictee() {
        assert_eq!(secondes_dictee(&wav_de_silence(16000, 1.5)).unwrap(), 1.5);
        assert_eq!(
            secondes_dictee(&wav_de_silence(44100, 1.0)).unwrap_err().texte(),
            "Le son reçu n’est pas celui de la dictée (WAV PCM 16 bits, mono, 16 kHz)."
        );
        assert!(secondes_dictee(b"RIFF").is_err());
        assert_eq!(wav(16000, &[0; 8000]), wav_de_silence(16000, 0.5));
        assert!(wav(16000, &[1, -2]).ends_with(&[1, 0, 0xfe, 0xff]));
    }

    /// Une trame MPEG-1 couche III à 128 kbit/s et 44,1 kHz (417 octets, 1152 échantillons).
    fn mp3(trames: usize) -> Vec<u8> {
        let mut octets = Vec::new();
        for _ in 0..trames {
            let mut trame = vec![0u8; 417];
            trame[..4].copy_from_slice(&[0xff, 0xfb, 0x90, 0x00]);
            octets.extend(trame);
        }
        octets
    }

    #[test]
    fn les_sons_de_la_voix() {
        let (genre, secondes) = son(&wav_de_silence(44100, 2.0)).unwrap();
        assert_eq!((genre, secondes), (Genre::Wav, 2.0));
        let (genre, secondes) = son(&mp3(100)).unwrap();
        assert_eq!(genre, Genre::Mp3);
        assert!((secondes - 100.0 * 1152.0 / 44100.0).abs() < 1e-9);
        // Du bruit qui contient des têtes de trame isolées n'est pas un son.
        let mut bruit = vec![0x55u8; 5000];
        bruit[100..104].copy_from_slice(&[0xff, 0xfb, 0x90, 0x00]);
        assert_eq!(
            son(&bruit).unwrap_err().texte(),
            "Ce fichier n’est pas un son lisible : un WAV ou un MP3 est attendu."
        );
    }
}
