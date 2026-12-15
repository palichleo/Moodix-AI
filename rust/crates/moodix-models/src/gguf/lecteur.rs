//! Lire un en-tête GGUF sans faire confiance au fichier : chaque longueur est bornée par ce qui a été lu, un
//! nombre au-delà de 2⁵³ est refusé (le format le permet, aucun fichier réel n'en a), un fichier coupé le dit.

/// Ce qui arrête une lecture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Faute {
    /// La suite est au-delà de ce qui a été lu : lire plus loin, ou le fichier est coupé.
    Coupe,
    /// Le fichier n'est pas un GGUF lisible (un nombre impossible, un type inconnu).
    Invalide,
}

/// Le plus grand entier qu'un nombre de JavaScript tient exactement : l'ancien code refusait au-delà.
pub const ENTIER_SUR: u64 = (1 << 53) - 1;

/// Les octets d'une valeur simple, par son type GGUF (ni texte, ni tableau).
pub fn largeur(genre: u32) -> Option<u64> {
    match genre {
        0 | 1 | 7 => Some(1),
        2 | 3 => Some(2),
        4..=6 => Some(4),
        10..=12 => Some(8),
        _ => None,
    }
}

pub const TEXTE: u32 = 8;
pub const TABLEAU: u32 = 9;

pub struct Curseur<'a> {
    pub octets: &'a [u8],
    pub position: usize,
    /// Une longueur au-delà de 2⁵³ : `Invalide` ; sinon `Coupe`, comme ce qui dépasse la lecture.
    pub strict: bool,
}

impl<'a> Curseur<'a> {
    pub fn new(octets: &'a [u8], position: usize) -> Self {
        Curseur {
            octets,
            position,
            strict: true,
        }
    }

    /// Avance de `longueur` octets ; leur début.
    pub fn avancer(&mut self, longueur: u64) -> Result<usize, Faute> {
        if longueur > ENTIER_SUR {
            return Err(if self.strict { Faute::Invalide } else { Faute::Coupe });
        }
        let reste = (self.octets.len() - self.position) as u64;
        if longueur > reste {
            return Err(Faute::Coupe);
        }
        let debut = self.position;
        // `longueur <= reste`, qui tient dans un usize.
        self.position += usize::try_from(longueur).map_err(|_| Faute::Coupe)?;
        Ok(debut)
    }

    pub fn morceau(&mut self, longueur: u64) -> Result<&'a [u8], Faute> {
        let debut = self.avancer(longueur)?;
        Ok(&self.octets[debut..self.position])
    }

    pub fn u8(&mut self) -> Result<u8, Faute> {
        Ok(self.morceau(1)?[0])
    }

    pub fn u32(&mut self) -> Result<u32, Faute> {
        let octets = self.morceau(4)?;
        Ok(u32::from_le_bytes([octets[0], octets[1], octets[2], octets[3]]))
    }

    pub fn i32(&mut self) -> Result<i32, Faute> {
        Ok(self.u32()?.cast_signed())
    }

    /// Un nombre de 64 bits tel quel.
    pub fn u64_brut(&mut self) -> Result<u64, Faute> {
        let octets = self.morceau(8)?;
        let mut tableau = [0; 8];
        tableau.copy_from_slice(octets);
        Ok(u64::from_le_bytes(tableau))
    }

    /// Un nombre de 64 bits qui sert de longueur ou de compte : au-delà de 2⁵³, `Invalide`.
    pub fn u64(&mut self) -> Result<u64, Faute> {
        let valeur = self.u64_brut()?;
        if valeur > ENTIER_SUR {
            return Err(Faute::Invalide);
        }
        Ok(valeur)
    }

    /// Un texte : sa longueur puis ses octets, lus en UTF-8 au mieux.
    pub fn texte(&mut self) -> Result<String, Faute> {
        let longueur = self.u64()?;
        Ok(String::from_utf8_lossy(self.morceau(longueur)?).into_owned())
    }

    /// Passe un texte sans le lire.
    pub fn sauter_texte(&mut self) -> Result<(), Faute> {
        let longueur = self.u64()?;
        self.avancer(longueur).map(|_| ())
    }

    /// Passe `nombre` valeurs de `largeur` octets.
    pub fn sauter(&mut self, largeur: u64, nombre: u64) -> Result<(), Faute> {
        let total = largeur
            .checked_mul(nombre)
            .ok_or(if self.strict { Faute::Invalide } else { Faute::Coupe })?;
        self.avancer(total).map(|_| ())
    }
}

/// Écrit `valeur` sur 4 octets à `position` (les en-têtes corrigés).
pub fn ecrire_u32(octets: &mut [u8], position: usize, valeur: u32) -> bool {
    match octets.get_mut(position..position + 4) {
        Some(place) => {
            place.copy_from_slice(&valeur.to_le_bytes());
            true
        }
        None => false,
    }
}

pub fn ecrire_u64(octets: &mut [u8], position: usize, valeur: u64) -> bool {
    match octets.get_mut(position..position + 8) {
        Some(place) => {
            place.copy_from_slice(&valeur.to_le_bytes());
            true
        }
        None => false,
    }
}

pub fn lire_u64(octets: &[u8], position: usize) -> Option<u64> {
    let place = octets.get(position..position + 8)?;
    let mut tableau = [0; 8];
    tableau.copy_from_slice(place);
    Some(u64::from_le_bytes(tableau))
}

#[cfg(test)]
pub mod fabrique {
    //! Des en-têtes GGUF faits à la main, pour les essais.

    pub fn u32(valeur: u32) -> Vec<u8> {
        valeur.to_le_bytes().to_vec()
    }
    pub fn u64(valeur: u64) -> Vec<u8> {
        valeur.to_le_bytes().to_vec()
    }
    pub fn texte(valeur: &str) -> Vec<u8> {
        let mut octets = u64(valeur.len() as u64);
        octets.extend_from_slice(valeur.as_bytes());
        octets
    }

    /// Une paire de métadonnées : clé, type, octets de la valeur.
    pub type Paire = (String, u32, Vec<u8>);
    /// Un tenseur : nom, dimensions, type, position.
    pub type Tenseur = (String, Vec<u64>, u32, u64);

    pub fn paire_texte(cle: &str, valeur: &str) -> Paire {
        (cle.into(), 8, texte(valeur))
    }
    pub fn paire_u32(cle: &str, valeur: u32) -> Paire {
        (cle.into(), 4, u32(valeur))
    }

    pub fn gguf(version: u32, paires: &[Paire], tenseurs: &[Tenseur]) -> Vec<u8> {
        let mut octets = b"GGUF".to_vec();
        octets.extend(u32(version));
        octets.extend(u64(tenseurs.len() as u64));
        octets.extend(u64(paires.len() as u64));
        for (cle, genre, valeur) in paires {
            octets.extend(texte(cle));
            octets.extend(u32(*genre));
            octets.extend(valeur);
        }
        for (nom, tailles, genre, position) in tenseurs {
            octets.extend(texte(nom));
            octets.extend(u32(tailles.len() as u32));
            for taille in tailles {
                octets.extend(u64(*taille));
            }
            octets.extend(u32(*genre));
            octets.extend(u64(*position));
        }
        octets
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_longueur_au_dela_de_la_lecture_est_une_coupe() {
        let octets = fabrique::u64(1000);
        let mut curseur = Curseur::new(&octets, 0);
        assert_eq!(curseur.texte(), Err(Faute::Coupe));
    }

    #[test]
    fn une_longueur_impossible_est_invalide() {
        let octets = fabrique::u64(u64::MAX);
        assert_eq!(Curseur::new(&octets, 0).texte(), Err(Faute::Invalide));
        let mut curseur = Curseur::new(&octets, 0);
        curseur.strict = false;
        assert_eq!(curseur.sauter(8, u64::MAX), Err(Faute::Coupe));
    }

    #[test]
    fn un_produit_qui_deborde_ne_passe_pas() {
        let octets = [0u8; 16];
        let mut curseur = Curseur::new(&octets, 0);
        assert_eq!(curseur.sauter(8, ENTIER_SUR), Err(Faute::Invalide));
        assert_eq!(curseur.position, 0);
    }
}
