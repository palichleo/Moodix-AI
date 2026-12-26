//! Un disque imaginé : le vrai, et par-dessus ce qu'on y aurait déjà fait. Prévoir une remise ou une liste de déplacements,
//! c'est la jouer ici : les mêmes questions, dans le même ordre, sans que rien ne bouge sur le vrai. Une couche vide est le vrai
//! disque : ce qui décide n'a donc qu'une écriture, et la prévision ne peut pas contredire ce qui se fera.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

#[cfg(windows)]
use axolithe_machine::renommer;

use crate::changements::{Contenu, Etat, LISTE_MAX, Liste, Nature, empreinte_de, lister};
use crate::workspace::{LIENS, defait, noms_longs, plus_proche_reel};

/// Ce qu'on a mis quelque part.
#[derive(Debug, Clone)]
enum Pose {
    /// Plus rien.
    Rien,
    /// Ce qui est vraiment à cet autre endroit, avec tout ce qu'il contient.
    Venu(PathBuf),
    Fichier(Contenu),
    /// Un dossier neuf.
    Dossier,
}

/// Ce qui se trouve quelque part.
#[derive(Debug, Clone)]
pub(crate) enum Ici {
    Rien,
    /// Ce que le vrai disque a là : le même endroit, ou celui d'où il vient.
    Vrai(PathBuf),
    Fichier(Contenu),
    Dossier,
}

#[derive(Debug, Default)]
pub(crate) struct Couche(BTreeMap<PathBuf, (PathBuf, Pose)>);

/// Windows ne distingue pas les noms par leur casse.
pub(crate) fn cle(chemin: &Path) -> PathBuf {
    if cfg!(windows) {
        PathBuf::from(chemin.to_string_lossy().to_lowercase())
    } else {
        chemin.to_owned()
    }
}

/// Le disque de `chemin`, ou de ce qui existe au-dessus de lui.
fn disque(chemin: &Path) -> Option<OsString> {
    let reel = plus_proche_reel(chemin);
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let infos = reel.ancestors().find_map(|dossier| fs::metadata(dossier).ok())?;
        Some(infos.dev().to_string().into())
    }
    #[cfg(not(unix))]
    reel.components()
        .next()
        .map(|debut| debut.as_os_str().to_ascii_lowercase())
}

impl Couche {
    pub fn ici(&self, chemin: &Path) -> Ici {
        if self.0.is_empty() {
            return Ici::Vrai(chemin.to_owned());
        }
        for (rang, ancetre) in chemin.ancestors().enumerate() {
            let Some((_, pose)) = self.0.get(&cle(ancetre)) else {
                continue;
            };
            return match pose {
                Pose::Venu(ou) if rang == 0 => Ici::Vrai(ou.clone()),
                Pose::Venu(ou) => Ici::Vrai(ou.join(chemin.strip_prefix(ancetre).unwrap_or(chemin))),
                Pose::Fichier(contenu) if rang == 0 => Ici::Fichier(contenu.clone()),
                Pose::Dossier if rang == 0 => Ici::Dossier,
                Pose::Rien | Pose::Fichier(_) | Pose::Dossier => Ici::Rien,
            };
        }
        Ici::Vrai(chemin.to_owned())
    }

    /// Où mène `chemin` par les liens qui s'y trouvent, ceux qui viennent d'être déplacés compris ; sur le vrai disque, le
    /// système les suit lui-même.
    pub fn suivre(&self, chemin: &Path) -> PathBuf {
        let mut chemin = chemin.to_owned();
        if self.0.is_empty() {
            return chemin;
        }
        for _ in 0..LIENS {
            let ancetres: Vec<&Path> = chemin.ancestors().collect();
            let par_un_lien = ancetres.into_iter().rev().find_map(|lien| {
                let Ici::Vrai(ou) = self.ici(lien) else { return None };
                let vers = fs::read_link(ou).ok()?;
                let reste = chemin.strip_prefix(lien).ok()?;
                Some(noms_longs(defait(&lien.parent()?.join(vers))).join(reste))
            });
            match par_un_lien {
                Some(suite) => chemin = suite,
                None => break,
            }
        }
        chemin
    }

    /// Ce qui a été mis sous `dossier`, à n'importe quelle profondeur.
    fn dessous<'a>(&'a self, dossier: &Path) -> impl Iterator<Item = (&'a PathBuf, &'a (PathBuf, Pose))> {
        let debut = cle(dossier);
        self.0
            .range(debut.clone()..)
            .take_while(move |(sienne, _)| sienne.starts_with(&debut))
            .filter({
                let debut = cle(dossier);
                move |(sienne, _)| **sienne != debut
            })
    }

    /// Ce qui se voit à `chemin` sans rien ouvrir.
    pub fn leger(&self, chemin: &Path) -> io::Result<Etat> {
        let neuf = |nature, taille, empreinte| Etat {
            nature,
            taille,
            date: None,
            empreinte,
        };
        match self.ici(chemin) {
            Ici::Rien => Err(io::Error::from(io::ErrorKind::NotFound)),
            Ici::Vrai(ou) => Etat::leger(&ou),
            Ici::Fichier(contenu) => Ok(neuf(Nature::Fichier, contenu.taille, Some(contenu.empreinte))),
            Ici::Dossier => Ok(neuf(Nature::Dossier, 0, None)),
        }
    }

    /// Rien à `chemin`, et le système le dit clairement.
    pub fn absent(&self, chemin: &Path) -> bool {
        matches!(self.leger(chemin), Err(erreur) if erreur.kind() == io::ErrorKind::NotFound)
    }

    /// Ce que `dossier` contient directement.
    fn enfants(&self, dossier: &Path) -> io::Result<Liste> {
        let mut enfants = Liste::new();
        let mut noter = |chemin: PathBuf, etat: &Etat| {
            let taille = (etat.nature != Nature::Dossier).then_some(etat.taille);
            enfants.push((chemin, taille));
        };
        if let Ici::Vrai(ou) = self.ici(dossier) {
            for entree in fs::read_dir(ou)? {
                let nom = entree?.file_name();
                // Ce qui a été mis là, ou en est parti, se voit plus bas.
                if !self.0.contains_key(&cle(&dossier.join(&nom))) {
                    let etat = self.leger(&dossier.join(&nom))?;
                    noter(nom.into(), &etat);
                }
            }
        }
        let profondeur = dossier.components().count() + 1;
        for (sienne, (chemin, _)) in self.dessous(dossier) {
            if sienne.components().count() == profondeur
                && let (Some(nom), Ok(etat)) = (chemin.file_name(), self.leger(chemin))
            {
                noter(nom.into(), &etat);
            }
        }
        Ok(enfants)
    }

    pub fn est_vide(&self, dossier: &Path) -> bool {
        self.enfants(dossier).is_ok_and(|enfants| enfants.is_empty())
    }

    pub fn lister(&self, dossier: &Path) -> io::Result<Option<Liste>> {
        if let (Ici::Vrai(ou), None) = (self.ici(dossier), self.dessous(dossier).next()) {
            return lister(&ou, LISTE_MAX);
        }
        let mut tout = Liste::new();
        let mut a_lire = vec![PathBuf::new()];
        while let Some(la) = a_lire.pop() {
            for (nom, taille) in self.enfants(&dossier.join(&la))? {
                if tout.len() >= LISTE_MAX {
                    return Ok(None);
                }
                if taille.is_none() {
                    a_lire.push(la.join(&nom));
                }
                tout.push((la.join(nom), taille));
            }
        }
        tout.sort();
        Ok(Some(tout))
    }

    /// Ce qui se trouve à `chemin` est-il encore ce que `etat` décrit ?
    pub fn est_encore(&self, etat: &Etat, chemin: &Path) -> io::Result<bool> {
        let ici = self.leger(chemin)?;
        if ici.nature != etat.nature {
            return Ok(false);
        }
        match etat.nature {
            Nature::Lien => Ok(ici.empreinte == etat.empreinte),
            Nature::Dossier => {
                let Some(liste) = self.lister(chemin)? else {
                    return Ok(false);
                };
                Ok(etat.empreinte.as_ref() == Some(&empreinte_de(&liste)))
            }
            Nature::Fichier if ici.taille != etat.taille => Ok(false),
            Nature::Fichier if ici.date.is_some() && ici.date == etat.date => Ok(true),
            Nature::Fichier => match (&etat.empreinte, self.ici(chemin)) {
                (Some(empreinte), Ici::Vrai(ou)) => Ok(Contenu::de(&fs::read(ou)?).empreinte == *empreinte),
                (Some(empreinte), _) => Ok(ici.empreinte.as_ref() == Some(empreinte)),
                (None, _) => Ok(false),
            },
        }
    }

    /// Les dossiers qui manquent au-dessus de `chemin`, le plus haut d'abord.
    pub fn dossiers_manquants(&self, chemin: &Path) -> Vec<PathBuf> {
        let mut manquants: Vec<PathBuf> = chemin
            .ancestors()
            .skip(1)
            .take_while(|dossier| !dossier.as_os_str().is_empty() && self.absent(dossier))
            .map(Path::to_owned)
            .collect();
        manquants.reverse();
        manquants
    }

    /// Un fichier est-il à la place d'un des dossiers où `chemin` se trouverait ?
    pub fn sous_un_fichier(&self, chemin: &Path) -> bool {
        let dessus = chemin.ancestors().skip(1).find(|dossier| !self.absent(dossier));
        dessus.is_some_and(|dessus| match self.ici(dessus) {
            Ici::Vrai(ou) => fs::metadata(ou).is_ok_and(|infos| !infos.is_dir()),
            Ici::Fichier(_) => true,
            Ici::Rien | Ici::Dossier => false,
        })
    }

    pub fn meme_disque(&self, un: &Path, autre: &Path) -> bool {
        let ou = |chemin: &Path| match self.ici(chemin) {
            Ici::Vrai(ou) => disque(ou.parent().unwrap_or(&ou)),
            Ici::Rien | Ici::Fichier(_) | Ici::Dossier => disque(chemin),
        };
        ou(un) == ou(autre)
    }

    /// Le système laisserait-il écrire dans ce fichier ? Ouvert, puis refermé sans y toucher.
    pub fn s_ecrit(&self, chemin: &Path) -> io::Result<()> {
        match self.ici(chemin) {
            Ici::Vrai(ou) => fs::OpenOptions::new().write(true).open(ou).map(|_| ()),
            Ici::Rien | Ici::Fichier(_) | Ici::Dossier => Ok(()),
        }
    }

    /// Le système laisserait-il ce nom partir (déplacé ou retiré) ? Demandé comme il le demandera, sans rien déplacer.
    pub fn part(&self, chemin: &Path) -> io::Result<()> {
        let Ici::Vrai(ou) = self.ici(chemin) else {
            return Ok(());
        };
        #[cfg(windows)]
        {
            // Un dossier dont un fichier est ouvert ne part pas, et seul le renommer le dit : sous le nom qu'il a déjà, à la
            // casse près, rien ne change.
            if Etat::leger(&ou)?.nature == Nature::Dossier {
                let ou = ou.canonicalize()?;
                return renommer::sans_ecraser(&ou, &ou);
            }
            use std::os::windows::fs::OpenOptionsExt;
            /// Le droit de retirer ou de renommer ; ouvrir un dossier ; un lien plutôt que ce qu'il désigne.
            const DELETE: u32 = 0x0001_0000;
            const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
            const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
            fs::OpenOptions::new()
                .access_mode(DELETE)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
                .open(ou)
                .map(|_| ())
        }
        #[cfg(not(windows))]
        {
            let dossier = fs::metadata(ou.parent().unwrap_or(&ou))?;
            if dossier.permissions().readonly() {
                return Err(io::Error::from(io::ErrorKind::PermissionDenied));
            }
            Ok(())
        }
    }

    fn creer_les_dossiers(&mut self, chemin: &Path) {
        for dossier in self.dossiers_manquants(chemin) {
            self.0.insert(cle(&dossier), (dossier, Pose::Dossier));
        }
    }

    /// `contenu` est maintenant à `chemin`.
    pub fn poser(&mut self, chemin: &Path, contenu: &Contenu) {
        self.creer_les_dossiers(chemin);
        self.0
            .insert(cle(chemin), (chemin.to_owned(), Pose::Fichier(contenu.clone())));
    }

    /// `chemin`, un fichier ou un dossier vide, n'est plus là.
    pub fn retirer(&mut self, chemin: &Path) {
        self.0.insert(cle(chemin), (chemin.to_owned(), Pose::Rien));
    }

    /// `de` est maintenant à `vers`, avec tout ce qu'il contient.
    pub fn deplacer(&mut self, de: &Path, vers: &Path) {
        let pose = match self.ici(de) {
            Ici::Rien => return,
            Ici::Vrai(ou) => Pose::Venu(ou),
            Ici::Fichier(contenu) => Pose::Fichier(contenu),
            Ici::Dossier => Pose::Dossier,
        };
        let dedans: Vec<(PathBuf, (PathBuf, Pose))> = self
            .dessous(de)
            .map(|(sienne, posee)| (sienne.clone(), posee.clone()))
            .collect();
        self.creer_les_dossiers(vers);
        self.retirer(de);
        for (sienne, _) in &dedans {
            self.0.remove(sienne);
        }
        // (Ce qui en était parti avant : la place est neuve.)
        let restes: Vec<PathBuf> = self.dessous(vers).map(|(sienne, _)| sienne.clone()).collect();
        for reste in restes {
            self.0.remove(&reste);
        }
        self.0.insert(cle(vers), (vers.to_owned(), pose));
        let profondeur = de.components().count();
        for (_, (chemin, posee)) in dedans {
            let relatif: PathBuf = chemin.components().skip(profondeur).collect();
            let chemin = vers.join(relatif);
            self.0.insert(cle(&chemin), (chemin, posee));
        }
    }
}

#[cfg(test)]
mod essais;
