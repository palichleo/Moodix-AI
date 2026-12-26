//! Ce qui distingue un fichier d'un autre : des morceaux à recopier de la base, et les octets qu'elle n'a pas. La base est
//! repérée par blocs de `BLOC` octets ; toute suite commune d'au moins deux blocs est retrouvée, où qu'elle soit dans l'un
//! et dans l'autre : une image embarquée, une partie déplacée, des retouches à plusieurs endroits.
//!
//! La forme : `c` début longueur (recopier de la base), ou `a` longueur octets (ajouter) ; nombres sur 4 octets, le poids
//! faible d'abord.

use std::collections::HashMap;

const BLOC: usize = 16;
const PAS: u64 = 0x0100_0000_01b3;

/// L'empreinte d'un bloc, qui se fait glisser d'un octet sans le relire.
fn marque(bloc: &[u8]) -> u64 {
    bloc.iter().fold(0, |somme: u64, &octet| {
        somme.wrapping_mul(PAS).wrapping_add(u64::from(octet))
    })
}

fn nombre(sortie: &mut Vec<u8>, n: usize) {
    // Les deux fichiers sont bornés bien sous 4 Go.
    sortie.extend_from_slice(&u32::try_from(n).unwrap_or(u32::MAX).to_le_bytes());
}

fn ajouter(sortie: &mut Vec<u8>, octets: &[u8]) {
    if !octets.is_empty() {
        sortie.push(b'a');
        nombre(sortie, octets.len());
        sortie.extend_from_slice(octets);
    }
}

/// Ce qui fait `neuf` à partir de `base`.
pub(super) fn entre(base: &[u8], neuf: &[u8]) -> Vec<u8> {
    let mut blocs: HashMap<u64, usize> = HashMap::new();
    for (rang, bloc) in base.as_chunks::<BLOC>().0.iter().enumerate() {
        blocs.entry(marque(bloc)).or_insert(rang * BLOC);
    }
    // Le poids du premier octet du bloc, à retirer quand il sort.
    let sortant = (1..BLOC).fold(1u64, |poids, _| poids.wrapping_mul(PAS));
    let mut sortie = Vec::new();
    // Les octets avant `ecrit` sont dits ; le bloc regardé commence à `ici`.
    let (mut ecrit, mut ici) = (0, 0);
    let mut somme = neuf.get(..BLOC).map_or(0, marque);
    while ici + BLOC <= neuf.len() {
        let trouve = blocs
            .get(&somme)
            .copied()
            .filter(|&debut| base[debut..debut + BLOC] == neuf[ici..ici + BLOC]);
        if let Some(debut) = trouve {
            let avant = base[..debut]
                .iter()
                .rev()
                .zip(neuf[ecrit..ici].iter().rev())
                .take_while(|(a, b)| a == b)
                .count();
            let apres = base[debut + BLOC..]
                .iter()
                .zip(&neuf[ici + BLOC..])
                .take_while(|(a, b)| a == b)
                .count();
            ajouter(&mut sortie, &neuf[ecrit..ici - avant]);
            sortie.push(b'c');
            nombre(&mut sortie, debut - avant);
            nombre(&mut sortie, avant + BLOC + apres);
            ici += BLOC + apres;
            ecrit = ici;
            somme = neuf.get(ici..ici + BLOC).map_or(0, marque);
        } else {
            if let Some(&entrant) = neuf.get(ici + BLOC) {
                somme = somme
                    .wrapping_sub(u64::from(neuf[ici]).wrapping_mul(sortant))
                    .wrapping_mul(PAS)
                    .wrapping_add(u64::from(entrant));
            }
            ici += 1;
        }
    }
    ajouter(&mut sortie, &neuf[ecrit..]);
    sortie
}

/// `base` avec son écart ; rien quand l'écart est abîmé, ne va pas avec elle, ou ferait plus de `max` octets.
pub(super) fn refaire(base: &[u8], mut ecart: &[u8], max: usize) -> Option<Vec<u8>> {
    let lire = |ecart: &mut &[u8]| -> Option<usize> {
        let (nombre, reste) = ecart.split_first_chunk::<4>()?;
        *ecart = reste;
        usize::try_from(u32::from_le_bytes(*nombre)).ok()
    };
    let mut sortie = Vec::new();
    while let Some((&geste, reste)) = ecart.split_first() {
        ecart = reste;
        let morceau = match geste {
            b'c' => {
                let debut = lire(&mut ecart)?;
                let longueur = lire(&mut ecart)?;
                base.get(debut..debut.checked_add(longueur)?)?
            }
            b'a' => {
                let longueur = lire(&mut ecart)?;
                let (octets, reste) = ecart.split_at_checked(longueur)?;
                ecart = reste;
                octets
            }
            _ => return None,
        };
        if sortie.len() + morceau.len() > max {
            return None;
        }
        sortie.extend_from_slice(morceau);
    }
    Some(sortie)
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Des octets sans motif, les mêmes à chaque fois.
    fn melange(graine: u64, longueur: usize) -> Vec<u8> {
        let mut etat = graine;
        (0..longueur)
            .map(|_| {
                etat = etat.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
                (etat >> 33) as u8
            })
            .collect()
    }

    fn aller_retour(base: &[u8], neuf: &[u8]) -> usize {
        let ecart = entre(base, neuf);
        assert_eq!(refaire(base, &ecart, neuf.len()).as_deref(), Some(neuf));
        ecart.len()
    }

    #[test]
    fn tout_fichier_se_refait_a_l_octet_pres() {
        let base = melange(1, 4000);
        for longueur in [0, 1, BLOC - 1, BLOC, BLOC + 1, 3 * BLOC + 5] {
            aller_retour(&base, &base[..longueur]);
            aller_retour(&base[..longueur], &base);
            aller_retour(&[], &base[..longueur]);
        }
        assert!(aller_retour(&base, &base) <= 9);
        aller_retour(&base, &melange(2, 4000));
        // Des motifs répétés, où un bloc est partout.
        aller_retour(&b"ab".repeat(500), &b"ab".repeat(700));
        aller_retour(&[0; 300], &[0; 1000]);
    }

    #[test]
    fn les_retouches_et_les_parties_deplacees_ne_coutent_qu_elles() {
        let base = melange(3, 100_000);
        let mut neuf = base.clone();
        neuf.splice(10..20, *b"retouche au debut");
        neuf.splice(50_000..50_000, *b"insertion au milieu");
        neuf.truncate(99_000);
        neuf.extend_from_slice(b"fin");
        assert!(aller_retour(&base, &neuf) < 200);
        let deplace = [&base[60_000..], &base[..60_000]].concat();
        assert!(aller_retour(&base, &deplace) < 40);
    }

    #[test]
    fn un_ecart_abime_ne_refait_rien() {
        let base = melange(4, 500);
        let neuf = [b"neuf".as_slice(), &base[100..400]].concat();
        let ecart = entre(&base, &neuf);
        // Coupé, son geste inconnu, plus gros que permis, ou avec une autre base trop courte.
        assert_eq!(refaire(&base, &ecart[..ecart.len() - 1], 1000), None);
        assert_eq!(refaire(&base, b"z", 1000), None);
        assert_eq!(refaire(&base, &ecart, neuf.len() - 1), None);
        assert_eq!(refaire(&base[..200], &ecart, 1000), None);
        assert_eq!(refaire(&base, b"c\xff\xff\xff\xff\x02\x00\x00\x00", 1000), None);
    }
}
