//! Le journal du moteur sur le disque (`journaux/moteur.log`) : ce que llama.cpp a dit, lu après un plantage ou un
//! modèle qui ne s'ouvre pas. Celui d'avant est gardé à côté ; à eux deux, ils ne dépassent jamais 4 Mo.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

const NOM: &str = "moteur.log";
const PRECEDENT: &str = "moteur.precedent.log";
/// Ce qu'un journal tient avant de laisser la place au suivant.
const MAX: u64 = 2 * 1024 * 1024;

#[derive(Default)]
pub struct Carnet {
    /// Rien : ce moteur n'écrit pas sur le disque (la dictée, la voix, les essais).
    dossier: Option<PathBuf>,
    ouvert: Option<(File, u64)>,
}

impl Carnet {
    pub fn new(dossier: Option<PathBuf>) -> Self {
        Carnet { dossier, ouvert: None }
    }

    /// Ajoute une ligne, datée. Un disque qui refuse ne gêne pas le moteur : la ligne reste dans le journal de la page.
    pub fn ecrire(&mut self, ligne: &str) {
        let Some(dossier) = &self.dossier else { return };
        if self.ouvert.as_ref().is_some_and(|(_, octets)| *octets >= MAX) {
            self.ouvert = None;
        }
        if self.ouvert.is_none() {
            let chemin = dossier.join(NOM);
            let _ = std::fs::create_dir_all(dossier);
            if std::fs::metadata(&chemin).is_ok_and(|infos| infos.len() >= MAX) {
                let _ = std::fs::rename(&chemin, dossier.join(PRECEDENT));
            }
            self.ouvert = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&chemin)
                .ok()
                .and_then(|fichier| {
                    let octets = fichier.metadata().ok()?.len();
                    // Ni l'un ni l'autre n'a pu laisser la place : plus rien ne s'ajoute.
                    (octets < MAX).then_some((fichier, octets))
                });
        }
        let Some((fichier, octets)) = &mut self.ouvert else {
            return;
        };
        let maintenant = time::OffsetDateTime::now_utc();
        let ligne = format!(
            "{} {:02}:{:02}:{:02} {ligne}\n",
            maintenant.date(),
            maintenant.hour(),
            maintenant.minute(),
            maintenant.second()
        );
        if fichier.write_all(ligne.as_bytes()).is_ok() {
            *octets += ligne.len() as u64;
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_journal_garde_celui_d_avant_et_ne_grossit_pas() {
        let dossier = tempfile::tempdir().unwrap();
        let journaux = dossier.path().join("journaux");
        let mut carnet = Carnet::new(Some(journaux.clone()));
        let ligne = "x".repeat(1000);
        for _ in 0..5000 {
            carnet.ecrire(&ligne);
        }
        let taille = |nom: &str| std::fs::metadata(journaux.join(nom)).unwrap().len();
        assert!(taille(NOM) > 0 && taille(NOM) <= MAX + 2000);
        assert!(taille(PRECEDENT) >= MAX && taille(PRECEDENT) <= MAX + 2000);
        // Rouvert, il continue le même.
        let avant = taille(NOM);
        Carnet::new(Some(journaux.clone())).ecrire("encore");
        assert!(taille(NOM) > avant);
        assert_eq!(std::fs::read_dir(&journaux).unwrap().count(), 2);
        Carnet::new(None).ecrire("rien");
    }
}
