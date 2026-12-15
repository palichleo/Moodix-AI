//! Les versions de Moodix : trois nombres, et une étiquette de travail facultative (`0.7.0-dev`), plus ancienne que
//! la version sans étiquette (lib/updates.mjs `newerVersion` ne prenait que les trois nombres). Une version plus
//! récente s'installe ; une égale ou plus ancienne jamais, quoi qu'un manifeste dise.

use std::cmp::Ordering;
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Version {
    pub nombres: [u64; 3],
    /// `dev`, `rc1`… : lettres, chiffres, points et tirets.
    pub etiquette: Option<String>,
}

impl Version {
    /// `1.2.3` ou `1.2.3-dev` ; rien d'autre (pas de zéro en tête, pas de `+`).
    pub fn lire(texte: &str) -> Option<Version> {
        let (nombres, etiquette) = match texte.split_once('-') {
            Some((nombres, etiquette)) => (nombres, Some(etiquette)),
            None => (texte, None),
        };
        let mut parties = nombres.split('.');
        let mut lu = [0u64; 3];
        for case in &mut lu {
            let partie = parties.next()?;
            let correct = !partie.is_empty()
                && partie.len() <= 15
                && partie.bytes().all(|o| o.is_ascii_digit())
                && (partie == "0" || !partie.starts_with('0'));
            if !correct {
                return None;
            }
            *case = partie.parse().ok()?;
        }
        if parties.next().is_some() {
            return None;
        }
        let etiquette = match etiquette {
            Some(e)
                if !e.is_empty()
                    && e.len() <= 32
                    && e.bytes().all(|o| o.is_ascii_alphanumeric() || o == b'.' || o == b'-') =>
            {
                Some(e.to_string())
            }
            Some(_) => return None,
            None => None,
        };
        Some(Version { nombres: lu, etiquette })
    }

    /// `self` est strictement plus récente que `autre`.
    pub fn plus_recente_que(&self, autre: &Version) -> bool {
        self.cmp(autre) == Ordering::Greater
    }
}

impl Ord for Version {
    fn cmp(&self, autre: &Self) -> Ordering {
        self.nombres
            .cmp(&autre.nombres)
            .then_with(|| match (&self.etiquette, &autre.etiquette) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(a), Some(b)) => a.cmp(b),
            })
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, autre: &Self) -> Option<Ordering> {
        Some(self.cmp(autre))
    }
}

impl fmt::Display for Version {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let [a, b, c] = self.nombres;
        write!(f, "{a}.{b}.{c}")?;
        if let Some(etiquette) = &self.etiquette {
            write!(f, "-{etiquette}")?;
        }
        Ok(())
    }
}

/// La version de ce programme (celle du workspace).
pub fn courante() -> Option<Version> {
    Version::lire(env!("CARGO_PKG_VERSION"))
}

#[cfg(test)]
mod essais {
    use super::*;

    fn v(texte: &str) -> Version {
        Version::lire(texte).unwrap()
    }

    #[test]
    fn l_ordre_suit_les_nombres_puis_l_etiquette() {
        assert!(v("0.7.1").plus_recente_que(&v("0.7.0")));
        assert!(v("0.10.0").plus_recente_que(&v("0.9.99")));
        assert!(v("0.7.0").plus_recente_que(&v("0.7.0-dev")));
        assert!(!v("0.7.0").plus_recente_que(&v("0.7.0")));
        assert!(!v("0.6.947").plus_recente_que(&v("0.7.0-dev")));
        assert_eq!(v("1.2.3-rc1").to_string(), "1.2.3-rc1");
    }

    #[test]
    fn une_forme_douteuse_n_est_pas_une_version() {
        for texte in [
            "", "1.2", "1.2.3.4", "01.2.3", "1.2.x", "1.2.3-", "1.2.3+b", "1.2.3-é", " 1.2.3",
        ] {
            assert_eq!(Version::lire(texte), None, "{texte}");
        }
        assert!(courante().is_some());
    }
}
