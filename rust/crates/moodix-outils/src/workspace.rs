//! Le Workspace : le dossier de l'ordinateur que l'agent lit et modifie (Agentix, `tools/workspace.rs`). Un chemin
//! s'y résout ; ce qui compte est où il tombe vraiment : un `..` ou un lien qui mène ailleurs est « dehors ». Sans
//! Workspace, l'agent travaille sur tout l'ordinateur.
//!
//! Agentix refusait tout chemin hors de son dossier. Moodix le permet et le dit (`Lieu`) : lire reste libre partout,
//! une écriture hors du Workspace demande l'accord (`accord`).

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use moodix_core::{Code, Probleme};

use crate::dossiers::Rangement;
use crate::empreintes::Empreintes;
use crate::outil::Echec;

/// Où tombe un chemin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lieu {
    /// Dans le Workspace, une fois les liens suivis.
    Dedans,
    /// Hors du Workspace.
    Dehors,
    /// Il n'y a pas de Workspace : tout l'ordinateur.
    SansWorkspace,
}

/// Un chemin résolu : tel que le modèle l'a voulu (les `..` défaits, les liens gardés) et où il tombe.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chemin {
    pub absolu: PathBuf,
    pub lieu: Lieu,
}

#[derive(Debug, Clone)]
pub struct Workspace {
    /// Le dossier, son chemin réel ; rien : tout l'ordinateur.
    racine: Option<PathBuf>,
    /// D'où partent les chemins relatifs : la racine, ou le dossier donné sans Workspace.
    depart: PathBuf,
    /// Le dossier de départ tient un dossier par travail (`dossiers`) : un fichier écrit sans le sien en reçoit un.
    rangement: Option<Arc<Rangement>>,
    /// Ce que la conversation sait du contenu des fichiers (`empreintes`).
    pub(crate) empreintes: Arc<Empreintes>,
}

/// Sous Windows, un chemin réel commence par `\\?\`, que ni le modèle ni une commande n'attendent.
fn simple(chemin: PathBuf) -> PathBuf {
    match chemin.to_str().and_then(|texte| texte.strip_prefix(r"\\?\")) {
        Some(reste) if reste.as_bytes().get(1) == Some(&b':') => PathBuf::from(reste),
        Some(_) | None => chemin,
    }
}

/// Le chemin réel de `cible` : sa plus longue partie qui existe, liens suivis, puis le reste tel quel.
pub(crate) fn plus_proche_reel(cible: &Path) -> PathBuf {
    let mut manquants = Vec::new();
    let mut courant = cible;
    loop {
        if let Ok(reel) = courant.canonicalize() {
            return manquants
                .iter()
                .rev()
                .fold(simple(reel), |chemin, nom| chemin.join(nom));
        }
        match (courant.parent(), courant.file_name()) {
            (Some(parent), Some(nom)) => {
                manquants.push(nom.to_owned());
                courant = parent;
            }
            (Some(_) | None, Some(_) | None) => return cible.to_owned(),
        }
    }
}

/// Le dossier réel de `dossier`, qui doit exister.
fn dossier_reel(dossier: &Path) -> Result<PathBuf, Probleme> {
    let absent = || Probleme::new(Code::DossierAbsent).avec("chemin", dossier.display());
    let reel = dossier.canonicalize().map_err(|erreur| absent().cause(erreur))?;
    if !reel.is_dir() {
        return Err(absent().cause("ce n'est pas un dossier"));
    }
    Ok(simple(reel))
}

/// Le dossier de `chemin` (lui-même s'il en est un), liens suivis, tel qu'un accord peut s'y limiter. Rien quand ce serait
/// trop : la racine d'un disque, le dossier personnel `maison`, ou un dossier qui le contient.
pub fn dossier_a_autoriser(chemin: &Path, maison: &Path) -> Option<PathBuf> {
    let reel = plus_proche_reel(chemin);
    let dossier = if reel.is_dir() { reel } else { reel.parent()?.to_owned() };
    let trop = dossier.parent().is_none() || plus_proche_reel(maison).starts_with(&dossier);
    (!trop).then_some(dossier)
}

/// `chemin` tombe-t-il dans `dossier` (un chemin réel), ses liens suivis ?
pub fn est_dans(chemin: &Path, dossier: &Path) -> bool {
    plus_proche_reel(chemin).starts_with(dossier)
}

/// Le dossier personnel de l'utilisateur.
pub fn maison() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_dir())
}

impl Workspace {
    /// Le Workspace `racine`, un dossier qui existe.
    pub fn dossier(racine: &Path) -> Result<Self, Probleme> {
        let racine = dossier_reel(racine)?;
        Ok(Self {
            depart: racine.clone(),
            racine: Some(racine),
            rangement: None,
            empreintes: Arc::default(),
        })
    }

    /// Sans Workspace : tout l'ordinateur ; un chemin relatif part de `depart`.
    pub fn aucun(depart: &Path) -> Result<Self, Probleme> {
        Ok(Self {
            racine: None,
            depart: dossier_reel(depart)?,
            rangement: None,
            empreintes: Arc::default(),
        })
    }

    /// Sans Workspace, en partant de `travaux`, où chaque travail a son dossier (`dossiers`).
    pub fn par_travail(travaux: &Path) -> Result<Self, Probleme> {
        Ok(Self {
            rangement: Some(Arc::default()),
            ..Self::aucun(travaux)?
        })
    }

    /// Avec ce que la conversation a déjà lu et écrit dans ses tours d'avant (`empreintes::Registre`).
    pub fn avec_empreintes(mut self, empreintes: Arc<Empreintes>) -> Self {
        self.empreintes = empreintes;
        self
    }

    /// Où écrire à `chemin`, dont voici le `contenu` : là, sauf un fichier sans dossier parmi les travaux.
    pub(crate) fn placer(&self, chemin: Chemin, contenu: &str) -> Chemin {
        match &self.rangement {
            Some(rangement) => Chemin {
                absolu: rangement.placer(&self.depart, chemin.absolu, contenu),
                lieu: chemin.lieu,
            },
            None => chemin,
        }
    }

    pub fn racine(&self) -> Option<&Path> {
        self.racine.as_deref()
    }

    /// Le dossier d'où partent les chemins relatifs, et où une commande tourne par défaut.
    pub fn depart(&self) -> &Path {
        &self.depart
    }

    /// Où tombe `absolu`, une fois ses liens suivis.
    pub fn lieu(&self, absolu: &Path) -> Lieu {
        match &self.racine {
            None => Lieu::SansWorkspace,
            Some(racine) if plus_proche_reel(absolu).starts_with(racine) => Lieu::Dedans,
            Some(_) => Lieu::Dehors,
        }
    }

    /// Le chemin que le modèle a écrit : relatif, il part du Workspace.
    pub fn resoudre(&self, saisi: &str) -> Result<Chemin, Echec> {
        let texte = saisi.trim();
        if texte.is_empty() {
            return Err(Echec::new("path must be a non-empty string"));
        }
        // Git Bash écrit /c/dossier sous Windows : ce que la commande a montré au modèle est accepté.
        let octets = texte.as_bytes();
        let lecteur = cfg!(windows)
            && octets.len() >= 2
            && octets[0] == b'/'
            && octets[1].is_ascii_alphabetic()
            && octets.get(2).is_none_or(|c| *c == b'/');
        let chemin = if lecteur {
            PathBuf::from(format!(
                "{}:{}",
                &texte[1..2],
                texte.get(2..).filter(|s| !s.is_empty()).unwrap_or("/")
            ))
        } else {
            PathBuf::from(texte)
        };
        let mut absolu = PathBuf::new();
        for partie in self.depart.join(chemin).components() {
            match partie {
                Component::ParentDir => {
                    absolu.pop();
                }
                Component::CurDir => {}
                autre @ (Component::Prefix(_) | Component::RootDir | Component::Normal(_)) => absolu.push(autre),
            }
        }
        if let Some(rangement) = &self.rangement {
            absolu = rangement.retrouver(&self.depart, absolu);
        }
        let lieu = self.lieu(&absolu);
        Ok(Chemin { absolu, lieu })
    }

    /// Comment le modèle lit un chemin : relatif dans le Workspace, entier ailleurs ; des `/` partout.
    pub fn afficher(&self, absolu: &Path) -> String {
        let relatif = self.racine.as_deref().and_then(|racine| {
            absolu.strip_prefix(racine).ok().map(Path::to_path_buf).or_else(|| {
                plus_proche_reel(absolu)
                    .strip_prefix(racine)
                    .ok()
                    .map(Path::to_path_buf)
            })
        });
        let texte = relatif
            .as_deref()
            .unwrap_or(absolu)
            .to_string_lossy()
            .replace('\\', "/");
        if texte.is_empty() { ".".into() } else { texte }
    }
}

#[cfg(test)]
mod essais;
