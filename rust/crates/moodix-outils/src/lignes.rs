//! Ce qu'une écriture change dans son fichier : les lignes ajoutées et retirées, comptées sur le fichier d'avant et
//! celui d'après, comme `git diff --numstat`. Une fin de ligne changée seule ne compte pas.

use std::fs;
use std::path::Path;

/// Les lignes ajoutées et retirées d'un fichier.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Lignes {
    pub plus: usize,
    pub moins: usize,
    /// Le fichier n'existait pas.
    pub cree: bool,
}

/// Un fichier d'avant plus lourd n'est pas relu pour être compté.
const AVANT_MAX: u64 = 16 * 1024 * 1024;
/// Les changements suivis un à un ; au-delà, tout ce qui sépare le début et la fin communs compte comme réécrit.
const ECARTS_MAX: usize = 4000;

/// Le fichier d'avant une écriture : `Ok(None)` quand il n'existe pas, une erreur quand il ne se lit pas.
pub(crate) fn avant(chemin: &Path) -> Result<Option<String>, ()> {
    match fs::metadata(chemin) {
        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Ok(infos) if infos.len() <= AVANT_MAX => fs::read(chemin)
            .map(|octets| Some(String::from_utf8_lossy(&octets).into_owned()))
            .map_err(|_| ()),
        Ok(_) | Err(_) => Err(()),
    }
}

impl Lignes {
    /// De `avant` (rien : le fichier n'existait pas) à `apres`.
    pub fn entre(avant: Option<&str>, apres: &str) -> Lignes {
        let (mut a, mut b): (Vec<&str>, Vec<&str>) =
            (avant.unwrap_or_default().lines().collect(), apres.lines().collect());
        let debut = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
        a.drain(..debut);
        b.drain(..debut);
        let fin = a.iter().rev().zip(b.iter().rev()).take_while(|(x, y)| x == y).count();
        a.truncate(a.len() - fin);
        b.truncate(b.len() - fin);
        // Lignes ajoutées + retirées = les écarts ; ajoutées − retirées = la différence des longueurs.
        let (plus, moins) = match ecarts(&a, &b) {
            Some(ecarts) => ((ecarts + b.len() - a.len()) / 2, (ecarts + a.len() - b.len()) / 2),
            None => (b.len(), a.len()),
        };
        Lignes {
            plus,
            moins,
            cree: avant.is_none(),
        }
    }
}

/// Le plus petit nombre de lignes à retirer et à ajouter pour passer de `a` à `b` (Myers, 1986) ; rien au-delà
/// d'`ECARTS_MAX`.
fn ecarts(a: &[&str], b: &[&str]) -> Option<usize> {
    let tout = a.len() + b.len();
    if a.is_empty() || b.is_empty() {
        return Some(tout);
    }
    let max = tout.min(ECARTS_MAX);
    // `loin[k + max]` : le rang le plus loin atteint dans `a` sur la diagonale `k` (rang dans `a` − rang dans `b`).
    // Décalé d'un de plus : les voisines des bords existent.
    let place = |k: isize| usize::try_from(k + max as isize + 1).unwrap_or_default();
    let mut loin = vec![0usize; 2 * max + 3];
    for d in 0..=max as isize {
        let mut k = -d;
        while k <= d {
            let descend = k == -d || (k != d && loin[place(k - 1)] < loin[place(k + 1)]);
            let mut x = if descend {
                loin[place(k + 1)]
            } else {
                loin[place(k - 1)] + 1
            };
            let mut y = usize::try_from(x as isize - k).unwrap_or_default();
            while x < a.len() && y < b.len() && a[x] == b[y] {
                x += 1;
                y += 1;
            }
            loin[place(k)] = x;
            if x >= a.len() && y >= b.len() {
                return usize::try_from(d).ok();
            }
            k += 2;
        }
    }
    None
}

#[cfg(test)]
mod essais {
    use super::*;

    fn entre(avant: &str, apres: &str) -> (usize, usize) {
        let lignes = Lignes::entre(Some(avant), apres);
        assert!(!lignes.cree);
        (lignes.plus, lignes.moins)
    }

    #[test]
    fn les_lignes_se_comptent_comme_git_les_compte() {
        assert_eq!(entre("a\nb\nc\n", "a\nb\nc\n"), (0, 0));
        assert_eq!(entre("a\nb\nc\n", "a\nx\nc\n"), (1, 1));
        assert_eq!(entre("a\nb\nc\n", "a\nb\nx\ny\nc\n"), (2, 0));
        assert_eq!(entre("a\nb\nc\n", ""), (0, 3));
        assert_eq!(entre("", "a\nb"), (2, 0));
        // Deux changements loin l'un de l'autre : ce qui est entre eux n'a pas changé.
        assert_eq!(entre("a\nb\nc\nd\ne\n", "A\nb\nc\nd\nE\nF\n"), (3, 2));
        assert_eq!(entre("a\nb\nc\na\nb\nb\na\n", "c\nb\na\nb\na\nc\n"), (2, 3));
        // Les fins de ligne seules ne comptent pas.
        assert_eq!(entre("a\r\nb\r\n", "a\nb\n"), (0, 0));
    }

    #[test]
    fn un_fichier_neuf_le_dit_et_une_grande_reecriture_reste_comptee() {
        assert_eq!(
            Lignes::entre(None, "a\nb\n"),
            Lignes {
                plus: 2,
                moins: 0,
                cree: true
            }
        );
        let texte = |mot: &str| (0..3000).map(|n| format!("{mot} {n}\n")).collect::<String>();
        assert_eq!(entre(&texte("avant"), &texte("apres")), (3000, 3000));
        assert_eq!(
            entre(&format!("{}fin", texte("a")), &format!("debut\n{}", texte("a"))),
            (1, 1)
        );
    }
}
