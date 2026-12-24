//! Le fichier où va la sortie d'un programme : du texte, que `read` lit pendant qu'il tourne. Il ne prend jamais plus de
//! `MAX` octets : le début reste, la fin suit ce que le programme écrit, et une ligne dit ce qui manque entre les deux.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read as _, Seek as _, SeekFrom, Write as _};
use std::path::Path;

use crate::taille::{coupure_apres, coupure_avant, taille_dite};

/// Ce que le fichier prend sur le disque, au plus.
pub(super) const MAX: u64 = 8 * 1024 * 1024;
/// Son début, gardé pour toujours une fois le milieu coupé.
const DEBUT: u64 = 2 * 1024 * 1024;
/// La fin gardée quand le fichier est plein ; elle s'allonge ensuite jusqu'à le remplir de nouveau. Recopiée une fois pour
/// deux écrites, elle n'use pas le disque.
const FIN: usize = 2 * 1024 * 1024;
/// Où chercher la fin d'une ligne pour y couper.
const LIGNE: usize = 4096;

pub(super) struct Journal {
    fichier: File,
    taille: u64,
    /// Où finit le début, une fois le milieu coupé, et les octets de texte qui n'y sont plus.
    coupe: Option<(u64, u64)>,
}

impl Journal {
    pub(super) fn ouvrir(chemin: &Path) -> io::Result<Self> {
        if let Some(dossier) = chemin.parent() {
            fs::create_dir_all(dossier)?;
        }
        let fichier = OpenOptions::new()
            .create(true)
            .truncate(true)
            .read(true)
            .write(true)
            .open(chemin)?;
        Ok(Self {
            fichier,
            taille: 0,
            coupe: None,
        })
    }

    /// Ajoute `texte`. `perdus` : ce que le programme avait écrit avant lui et qui n'a pas pu être suivi, en octets ; la fin
    /// repart alors d'ici.
    pub(super) fn ecrire(&mut self, texte: &str, perdus: u64) -> io::Result<()> {
        let (mut reste, mut perdus) = (texte, perdus);
        loop {
            // Par morceaux : le fichier ne dépasse jamais sa taille, même le temps d'une écriture.
            let (morceau, suite) = reste.split_at(coupure_avant(reste, FIN));
            self.ajouter(morceau, std::mem::take(&mut perdus))?;
            if suite.is_empty() {
                return Ok(());
            }
            reste = suite;
        }
    }

    fn ajouter(&mut self, texte: &str, perdus: u64) -> io::Result<()> {
        if perdus == 0 && self.taille + texte.len() as u64 <= MAX {
            self.fichier.write_all(texte.as_bytes())?;
            self.taille += texte.len() as u64;
            return Ok(());
        }
        let (tete, deja) = match self.coupe {
            Some(coupe) => coupe,
            None => (self.fin_du_debut()?, 0),
        };
        // La marque d'avant n'est pas du texte du programme.
        let suite = tete + if deja > 0 { marque(deja).len() as u64 } else { 0 };
        let queue = if perdus > 0 {
            String::new()
        } else {
            self.lire(suite.max(self.taille.saturating_sub(FIN as u64)), self.taille)?
                .1
        };
        let queue = &queue[debut_de_ligne(&queue, usize::from(!queue.is_empty()))..];
        let coupes = deja + perdus + (self.taille - suite).saturating_sub(queue.len() as u64);
        let marque = marque(coupes);
        self.fichier.set_len(tete)?;
        self.fichier.seek(SeekFrom::Start(tete))?;
        for morceau in [marque.as_str(), queue, texte] {
            self.fichier.write_all(morceau.as_bytes())?;
        }
        self.taille = tete + (marque.len() + queue.len() + texte.len()) as u64;
        self.coupe = Some((tete, coupes));
        Ok(())
    }

    /// La fin d'une ligne au plus près de `DEBUT`, ou d'un caractère si aucune ne finit là.
    fn fin_du_debut(&mut self) -> io::Result<u64> {
        if self.taille <= DEBUT {
            return Ok(self.taille);
        }
        let (depuis, bout) = self.lire(DEBUT - LIGNE as u64, DEBUT)?;
        let garde = bout.rfind('\n').map_or(bout.len(), |rang| rang + 1);
        Ok(depuis + garde as u64)
    }

    /// Le texte de `depuis` à `jusque`, sans les caractères coupés à ses deux bouts, et où il commence.
    fn lire(&mut self, depuis: u64, jusque: u64) -> io::Result<(u64, String)> {
        let taille = usize::try_from(jusque.saturating_sub(depuis)).map_err(io::Error::other)?;
        let mut octets = vec![0; taille];
        self.fichier.seek(SeekFrom::Start(depuis))?;
        self.fichier.read_exact(&mut octets)?;
        let entame = octets.iter().take_while(|octet| **octet & 0xC0 == 0x80).count();
        octets.drain(..entame);
        let entiers = match std::str::from_utf8(&octets) {
            Ok(texte) => texte.len(),
            Err(erreur) => erreur.valid_up_to(),
        };
        octets.truncate(entiers);
        let texte = String::from_utf8(octets).map_err(io::Error::other)?;
        Ok((depuis + entame as u64, texte))
    }
}

/// Où commencer un texte dont les `trop` premiers octets partent : au début d'une ligne s'il y en a une tout près, sinon
/// entre deux caractères. Rien ne part : à son début.
fn debut_de_ligne(texte: &str, trop: usize) -> usize {
    if trop == 0 {
        return 0;
    }
    let depuis = coupure_apres(texte, trop);
    let jusque = coupure_avant(texte, depuis + LIGNE).max(depuis);
    texte[depuis..jusque]
        .find('\n')
        .map_or(depuis, |rang| depuis + rang + 1)
}

/// La ligne qui dit ce qui manque. Sa longueur ne dépend que de `coupes`.
fn marque(coupes: u64) -> String {
    let coupes = usize::try_from(coupes).unwrap_or(usize::MAX);
    format!(
        "\n[{} of output cut here: the beginning and the end are kept]\n",
        taille_dite(coupes)
    )
}

#[cfg(test)]
mod essais {
    use super::*;

    fn lignes(de: usize, a: usize) -> String {
        (de..a).map(|n| format!("ligne {n} é\n")).collect()
    }

    #[test]
    fn un_fichier_plein_garde_son_debut_et_sa_fin_et_dit_ce_qui_manque() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("programmes/1.log");
        let mut journal = Journal::ouvrir(&chemin).unwrap();
        let (mut ecrits, mut plus_gros) = (0u64, 0);
        let total = 3_000_000;
        for de in (0..total).step_by(20_000) {
            let texte = lignes(de, de + 20_000);
            ecrits += texte.len() as u64;
            journal.ecrire(&texte, 0).unwrap();
            plus_gros = plus_gros.max(fs::metadata(&chemin).unwrap().len());
            assert_eq!(fs::metadata(&chemin).unwrap().len(), journal.taille);
        }
        assert!(
            ecrits > 5 * MAX && plus_gros <= MAX,
            "{ecrits} écrits, {plus_gros} au plus"
        );
        let garde = fs::read_to_string(&chemin).unwrap();
        assert!(garde.starts_with("ligne 0 é\nligne 1 é\n"));
        assert!(garde.ends_with(&format!("ligne {} é\n", total - 1)));
        let marques: Vec<&str> = garde.lines().filter(|ligne| ligne.starts_with('[')).collect();
        assert_eq!(marques.len(), 1, "{marques:?}");
        // Rien n'est coupé au milieu d'une ligne, et le compte est juste.
        assert!(garde.lines().all(|ligne| ligne.is_empty()
            || ligne.starts_with('[')
            || (ligne.starts_with("ligne ") && ligne.ends_with('é'))));
        let (_, coupes) = journal.coupe.unwrap();
        assert_eq!(garde.len() as u64 + coupes, ecrits + marque(coupes).len() as u64);
        assert!(marques[0].starts_with(&format!("[{} of output cut here", taille_dite(coupes as usize))));
    }

    #[test]
    fn une_ligne_sans_fin_est_tenue_aussi() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("1.log");
        let mut journal = Journal::ouvrir(&chemin).unwrap();
        for _ in 0..30 {
            journal.ecrire(&"é".repeat(500_001), 0).unwrap();
        }
        journal.ecrire("fin", 0).unwrap();
        let garde = fs::read_to_string(&chemin).unwrap();
        assert!(garde.len() as u64 <= MAX && garde.starts_with('é') && garde.ends_with("éfin"));
        // Un seul envoi plus gros que tout.
        journal.ecrire(&format!("{}bout", "é".repeat(10_000_000)), 0).unwrap();
        let garde = fs::read_to_string(&chemin).unwrap();
        assert!(garde.len() as u64 <= MAX && garde.starts_with('é') && garde.ends_with("ébout"));
    }

    #[test]
    fn ce_qui_n_a_pas_pu_etre_suivi_est_dit_aussi() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("1.log");
        let mut journal = Journal::ouvrir(&chemin).unwrap();
        journal.ecrire("un\ndeux\n", 0).unwrap();
        journal.ecrire("cent\n", 2048).unwrap();
        journal.ecrire("cent un\n", 0).unwrap();
        assert_eq!(
            fs::read_to_string(&chemin).unwrap(),
            "un\ndeux\n\n[2 KB of output cut here: the beginning and the end are kept]\ncent\ncent un\n"
        );
        journal.ecrire("mille\n", 1024).unwrap();
        let garde = fs::read_to_string(&chemin).unwrap();
        assert!(garde.starts_with("un\ndeux\n\n[3 KB of output cut here"), "{garde}");
        assert!(garde.ends_with("]\nmille\n"), "{garde}");
    }
}
