//! Lire la sortie d'un programme ligne par ligne, sans faire confiance à ce qu'il écrit : une ligne sans fin est
//! coupée (le reste jusqu'au saut de ligne est perdu), un texte qui n'est pas de l'UTF-8 est lu au mieux.

use std::io;

use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};

/// La plus longue ligne gardée, en octets.
pub const LIGNE_MAX: usize = 64 * 1024;

pub struct Lignes<R> {
    lecteur: BufReader<R>,
    ligne: Vec<u8>,
}

impl<R: AsyncRead + Unpin> Lignes<R> {
    pub fn new(lecteur: R) -> Self {
        Lignes {
            lecteur: BufReader::new(lecteur),
            ligne: Vec::new(),
        }
    }

    /// La ligne suivante, sans son saut de ligne (`\n` ou `\r\n`) ; `None` à la fin.
    pub async fn suivante(&mut self) -> io::Result<Option<String>> {
        self.ligne.clear();
        let mut lu_quelque_chose = false;
        loop {
            let tampon = self.lecteur.fill_buf().await?;
            if tampon.is_empty() {
                if !lu_quelque_chose {
                    return Ok(None);
                }
                break;
            }
            lu_quelque_chose = true;
            let (morceau, fin) = match tampon.iter().position(|&octet| octet == b'\n') {
                Some(position) => (&tampon[..position], Some(position + 1)),
                None => (tampon, None),
            };
            let place = LIGNE_MAX.saturating_sub(self.ligne.len());
            self.ligne.extend_from_slice(&morceau[..morceau.len().min(place)]);
            let consomme = fin.unwrap_or(tampon.len());
            self.lecteur.consume(consomme);
            if fin.is_some() {
                break;
            }
        }
        if self.ligne.last() == Some(&b'\r') {
            self.ligne.pop();
        }
        Ok(Some(String::from_utf8_lossy(&self.ligne).into_owned()))
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    async fn toutes(octets: &[u8]) -> Vec<String> {
        let mut lignes = Lignes::new(octets);
        let mut vues = Vec::new();
        while let Some(ligne) = lignes.suivante().await.unwrap() {
            vues.push(ligne);
        }
        vues
    }

    #[tokio::test]
    async fn les_lignes_sont_coupees_aux_sauts() {
        assert_eq!(toutes(b"a\r\nb\n\nc").await, vec!["a", "b", "", "c"]);
        assert!(toutes(b"").await.is_empty());
    }

    #[tokio::test]
    async fn une_ligne_sans_fin_est_bornee() {
        let mut octets = vec![b'x'; LIGNE_MAX * 3];
        octets.extend_from_slice(b"\nsuite\n");
        let lignes = toutes(&octets).await;
        assert_eq!(lignes.len(), 2);
        assert_eq!(lignes[0].len(), LIGNE_MAX);
        assert_eq!(lignes[1], "suite");
    }

    #[tokio::test]
    async fn un_texte_abime_est_lu_au_mieux() {
        assert_eq!(toutes(b"caf\xe9 ok\n").await, vec!["caf\u{fffd} ok"]);
    }
}
