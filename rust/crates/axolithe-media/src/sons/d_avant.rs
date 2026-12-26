//! Les sons d'avant : chaque projet avait son dossier, `montages/<projet>/sons`. Ils viennent une fois dans celui de toutes
//! les bobines, renommés, jamais copiés. Deux sons du même nom : le même contenu n'en fait qu'un ; différents, le premier
//! garde le nom, l'autre en prend un tiré de son projet, toujours le même, que ses bobines disent
//! (`axolithe_store::bobines::d_avant`). Coupé n'importe où, cela se finit au lancement suivant ; en attendant, et sur un
//! disque qui refuse, un son se lit là où il est.

use std::collections::HashMap;
use std::fs;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use sha2::{Digest as _, Sha256};

use super::{Carte, LAISSE, Sons, carte_de, fichier_son, identifiant};

/// Un son encore dans le dossier de son projet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SonDAvant {
    pub projet: String,
    pub chemin: PathBuf,
    /// Son nom parmi les sons de toutes les bobines ; rien quand le même son y est déjà.
    pub vers: Option<String>,
}

impl SonDAvant {
    pub fn nom(&self) -> String {
        nom_de(&self.chemin)
    }
}

fn nom_de(chemin: &Path) -> String {
    chemin
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Les fichiers de sons d'un dossier, dans l'ordre ; aucun lien. Rien si le dossier n'est pas là.
pub(super) fn noms(dossier: &Path) -> io::Result<Vec<String>> {
    let entrees = match fs::read_dir(dossier) {
        Ok(entrees) => entrees,
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(erreur) => return Err(erreur),
    };
    let mut noms = Vec::new();
    for entree in entrees {
        let entree = entree?;
        let nom = entree.file_name().to_string_lossy().into_owned();
        if fichier_son(&nom) && entree.file_type()?.is_file() {
            noms.push(nom);
        }
    }
    noms.sort();
    Ok(noms)
}

/// Le nom que prend le son `fichier` de `projet` quand un autre a déjà le sien.
fn autre_nom(projet: &str, fichier: &str) -> String {
    let empreinte = Sha256::digest(format!("{projet}/{fichier}").as_bytes());
    let mut octets = [0u8; 16];
    octets.copy_from_slice(&empreinte[..16]);
    format!("{}.wav", uuid::Builder::from_random_bytes(octets).into_uuid())
}

fn meme_contenu(un: &Path, autre: &Path) -> io::Result<bool> {
    let (mut un, mut autre) = (fs::File::open(un)?, fs::File::open(autre)?);
    if un.metadata()?.len() != autre.metadata()?.len() {
        return Ok(false);
    }
    let (mut ici, mut la) = (vec![0u8; 1 << 16], vec![0u8; 1 << 16]);
    loop {
        let lu = un.read(&mut ici)?;
        if lu == 0 {
            return Ok(true);
        }
        autre.read_exact(&mut la[..lu])?;
        if ici[..lu] != la[..lu] {
            return Ok(false);
        }
    }
}

impl Sons {
    /// Les dossiers de sons d'avant, projet par projet, toujours dans le même ordre.
    fn dossiers_d_avant(&self) -> io::Result<Vec<(String, PathBuf)>> {
        let entrees = match fs::read_dir(&self.dossier) {
            Ok(entrees) => entrees,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(erreur) => return Err(erreur),
        };
        let mut dossiers = Vec::new();
        for entree in entrees {
            let projet = entree?.file_name().to_string_lossy().into_owned();
            let sons = self.dossier.join(&projet).join("sons");
            if (projet == "inbox" || identifiant(&projet)) && sons.is_dir() {
                dossiers.push((projet, sons));
            }
        }
        dossiers.sort();
        Ok(dossiers)
    }

    /// Les sons encore à leur place d'avant, et le nom que chacun a pour les bobines.
    pub fn d_avant(&self) -> io::Result<Vec<SonDAvant>> {
        let dossiers = self.dossiers_d_avant()?;
        if dossiers.is_empty() {
            return Ok(Vec::new());
        }
        let ici = self.ici();
        let mut pris: HashMap<String, PathBuf> = noms(&ici)?
            .into_iter()
            .map(|nom| (nom.clone(), ici.join(nom)))
            .collect();
        let mut sons = Vec::new();
        for (projet, dossier) in dossiers {
            for nom in noms(&dossier)? {
                let chemin = dossier.join(&nom);
                let vers = match pris.get(&nom) {
                    None => Some(nom),
                    Some(autre) if meme_contenu(autre, &chemin)? => None,
                    Some(_) => Some(autre_nom(&projet, &nom)),
                };
                if let Some(vers) = &vers {
                    pris.insert(vers.clone(), chemin.clone());
                }
                sons.push(SonDAvant {
                    projet: projet.clone(),
                    chemin,
                    vers,
                });
            }
        }
        Ok(sons)
    }

    /// Le son `fichier` des bobines, s'il est encore à sa place d'avant.
    pub(super) fn a_sa_place_d_avant(&self, fichier: &str) -> Option<PathBuf> {
        self.d_avant()
            .inspect_err(|erreur| tracing::warn!("sons d'avant : {erreur}"))
            .ok()?
            .into_iter()
            .find(|son| son.vers.as_deref() == Some(fichier))
            .map(|son| son.chemin)
    }

    /// Range les sons d'avant dans le dossier de toutes les bobines ; rend combien. Un son que Windows tient, ou un disque
    /// qui refuse, attend le lancement suivant à sa place ; les autres passent.
    pub fn ranger(&self) -> io::Result<usize> {
        let ici = self.ici();
        let mut ranges = 0;
        for son in self.d_avant()? {
            match ranger_un(&ici, &son) {
                Ok(()) => ranges += 1,
                Err(erreur) => tracing::warn!("{} non rangé : {erreur}", son.chemin.display()),
            }
        }
        for (_, dossier) in self.dossiers_d_avant()? {
            retirer_les_restes(&dossier);
            // Un dossier qui tient encore quelque chose reste.
            let _ = fs::remove_dir(&dossier);
            if let Some(projet) = dossier.parent() {
                let _ = fs::remove_dir(projet);
            }
        }
        Ok(ranges)
    }
}

/// Sa carte d'abord, puis lui : tant qu'il est là, il reste à ranger.
fn ranger_un(ici: &Path, son: &SonDAvant) -> io::Result<()> {
    let carte = son.chemin.with_extension("json");
    let Some(vers) = &son.vers else {
        fs::remove_file(&son.chemin)?;
        let _ = fs::remove_file(&carte);
        return Ok(());
    };
    fs::create_dir_all(ici)?;
    let deplacer = |de: &Path, vers: &Path| axolithe_core::fichiers::renommer_avec_reessai(de, vers, 50);
    let nouvelle = ici.join(carte_de(vers));
    if *vers == son.nom() {
        if carte.is_file() {
            deplacer(&carte, &nouvelle)?;
        }
    } else if let Some(lue) = fs::read(&carte)
        .ok()
        .and_then(|texte| serde_json::from_slice::<Carte>(&texte).ok())
    {
        let quand = fs::metadata(&carte)?.modified()?;
        let dite = Carte {
            file: vers.clone(),
            ..lue
        };
        axolithe_core::fichiers::ecrire_entier(&nouvelle, &serde_json::to_vec(&dite)?)?;
        // Son âge le suit : il part une semaine après sa dernière bobine, pas après ce lancement.
        fs::File::options().write(true).open(&nouvelle)?.set_modified(quand)?;
    }
    deplacer(&son.chemin, &ici.join(vers))?;
    let _ = fs::remove_file(&carte);
    Ok(())
}

/// Ce qu'une écriture arrêtée a laissé dans un dossier d'avant, et une carte dont le son est déjà parti.
fn retirer_les_restes(dossier: &Path) {
    let Ok(entrees) = fs::read_dir(dossier) else { return };
    for entree in entrees.flatten() {
        let nom = entree.file_name().to_string_lossy().into_owned();
        let vieux = entree
            .metadata()
            .and_then(|infos| infos.modified())
            .ok()
            .and_then(|quand| SystemTime::now().duration_since(quand).ok())
            .is_some_and(|age| age > LAISSE);
        let seule =
            nom.strip_suffix(".json").is_some_and(identifiant) && !dossier.join(nom.replace(".json", ".wav")).exists();
        if vieux && (seule || nom.ends_with(".tmp")) {
            let _ = fs::remove_file(entree.path());
        }
    }
}

#[cfg(test)]
mod essais;
