//! Le Workspace : le dossier de l'ordinateur que l'agent lit et modifie (Agentix, `tools/workspace.rs`). Un chemin
//! s'y résout ; ce qui compte est où il tombe vraiment : un `..` ou un lien qui mène ailleurs est « dehors ». Sans
//! Workspace, l'agent travaille sur tout l'ordinateur.
//!
//! Agentix refusait tout chemin hors de son dossier. Moodix le permet et le dit (`Lieu`) : lire reste libre partout,
//! une écriture hors du Workspace demande l'accord (`accord`). Un chemin du réseau (`\\serveur\partage`) mène ailleurs que
//! sur cet ordinateur : le suivre, c'est déjà joindre ce serveur. Il se situe donc sans être touché.

use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::Arc;

use moodix_core::fichiers::meme_fichier;
use moodix_core::{Code, Probleme};

use crate::dossiers::Rangement;
use crate::empreintes::Empreintes;
use crate::lances::se_lance;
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
    /// Sur un serveur du réseau qui n'est pas celui du Workspace : rien n'y est lu, pas même s'il existe, avant l'accord.
    Reseau,
    /// Où que ce soit, là où un autre programme lance de lui-même ce qu'il trouve (`.git`, `.vscode`…, `lances`). D'une
    /// écriture seulement.
    SeLance,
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
    /// Les fichiers qu'aucun outil n'ouvre, quel que soit l'accord : les clés de Moodix.
    secrets: Vec<PathBuf>,
}

/// Sous Windows, un chemin réel commence par `\\?\`, que ni le modèle ni une commande n'attendent.
fn simple(chemin: PathBuf) -> PathBuf {
    match chemin.to_str().and_then(|texte| texte.strip_prefix(r"\\?\")) {
        Some(reste) if reste.as_bytes().get(1) == Some(&b':') => PathBuf::from(reste),
        Some(_) | None => chemin,
    }
}

/// Les liens suivis d'affilée, au plus : au-delà, ils tournent en rond.
pub(crate) const LIENS: usize = 40;

/// Le chemin réel de `cible` : sa plus longue partie qui existe, liens suivis, puis le reste tel quel. Un lien dont la
/// cible n'existe pas encore est suivi aussi : écrire à travers lui la créerait là où il mène.
pub(crate) fn plus_proche_reel(cible: &Path) -> PathBuf {
    let mut manquants = Vec::new();
    let mut courant = cible.to_owned();
    let mut liens = 0;
    loop {
        if let Ok(reel) = courant.canonicalize() {
            return manquants
                .iter()
                .rev()
                .fold(simple(reel), |chemin, nom| chemin.join(nom));
        }
        let (Some(parent), Some(nom)) = (courant.parent(), courant.file_name()) else {
            return cible.to_owned();
        };
        courant = match fs::read_link(&courant) {
            Ok(vers) if liens < LIENS => {
                liens += 1;
                defait(&parent.join(vers))
            }
            Ok(_) | Err(_) => {
                manquants.push(nom.to_owned());
                parent.to_owned()
            }
        };
    }
}

/// `chemin` sans ses `.` et ses `..`, d'après son seul texte.
pub(crate) fn defait(chemin: &Path) -> PathBuf {
    let mut entier = PathBuf::new();
    for partie in chemin.components() {
        match partie {
            Component::ParentDir => {
                entier.pop();
            }
            Component::CurDir => {}
            autre @ (Component::Prefix(_) | Component::RootDir | Component::Normal(_)) => entier.push(autre),
        }
    }
    entier
}

/// Le serveur d'un chemin du réseau (`\\serveur\partage`), en minuscules ; rien pour un chemin de cet ordinateur. Un nom
/// propre à Windows (`\\.\pipe`, `\\?\GLOBALROOT`) peut mener au réseau lui aussi : il compte comme un serveur.
pub fn serveur(chemin: &Path) -> Option<String> {
    let Some(Component::Prefix(debut)) = chemin.components().next() else {
        return None;
    };
    let nom = match debut.kind() {
        Prefix::UNC(serveur, _) | Prefix::VerbatimUNC(serveur, _) => serveur,
        Prefix::DeviceNS(nom) | Prefix::Verbatim(nom) => nom,
        Prefix::Disk(_) | Prefix::VerbatimDisk(_) => return None,
    };
    let nom = nom.to_string_lossy().to_lowercase();
    // `\\.\F:\dossier` est un disque.
    (!(nom.len() == 2 && nom.ends_with(':'))).then_some(nom)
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
/// trop : la racine d'un disque, le dossier personnel `maison`, ou un dossier qui le contient. Sur le réseau, rien n'est
/// suivi : le dossier est lu dans le chemin.
pub fn dossier_a_autoriser(chemin: &Path, maison: &Path) -> Option<PathBuf> {
    if serveur(chemin).is_some() {
        let dossier = if chemin.extension().is_some() {
            chemin.parent()?
        } else {
            chemin
        };
        return dossier.parent().is_some().then(|| dossier.to_owned());
    }
    let reel = plus_proche_reel(chemin);
    let dossier = if reel.is_dir() { reel } else { reel.parent()?.to_owned() };
    let trop = dossier.parent().is_none() || plus_proche_reel(maison).starts_with(&dossier);
    (!trop).then_some(dossier)
}

/// `chemin`, liens suivis, tel qu'un accord peut se limiter à ce fichier. Sur le réseau, rien n'est suivi.
pub fn fichier_a_autoriser(chemin: &Path) -> PathBuf {
    if serveur(chemin).is_some() {
        return chemin.to_owned();
    }
    plus_proche_reel(chemin)
}

/// `chemin` tombe-t-il dans `dossier` (un chemin réel), ses liens suivis ? Un serveur que `dossier` ne nomme pas n'est pas
/// joint pour le savoir.
pub fn est_dans(chemin: &Path, dossier: &Path) -> bool {
    match (serveur(chemin), serveur(dossier)) {
        (None, None) => plus_proche_reel(chemin).starts_with(dossier),
        (le_sien, voulu) => le_sien == voulu && plus_proche_reel(chemin).starts_with(plus_proche_reel(dossier)),
    }
}

/// Le dossier personnel de l'utilisateur.
pub fn maison() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_dir())
}

impl Lieu {
    /// Des lieux que touche une même demande, le plus grand est celui qui la décide.
    pub fn exigence(self) -> u8 {
        match self {
            Lieu::Dedans => 0,
            Lieu::SansWorkspace => 1,
            Lieu::Dehors => 2,
            Lieu::Reseau => 3,
            Lieu::SeLance => 4,
        }
    }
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
            secrets: Vec::new(),
        })
    }

    /// Sans Workspace : tout l'ordinateur ; un chemin relatif part de `depart`.
    pub fn aucun(depart: &Path) -> Result<Self, Probleme> {
        Ok(Self {
            racine: None,
            depart: dossier_reel(depart)?,
            rangement: None,
            empreintes: Arc::default(),
            secrets: Vec::new(),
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

    /// Ce que la conversation sait des fichiers, à garder pendant qu'un accord est attendu.
    pub fn empreintes_connues(&self) -> Vec<(String, u64)> {
        self.empreintes.connues()
    }

    /// … et à lui rendre après un arrêt de Moodix.
    pub fn connaitre(&self, connues: &[(String, u64)]) {
        self.empreintes.connaitre(connues);
    }

    /// Avec les fichiers qu'aucun outil n'ouvre.
    pub fn avec_secrets(mut self, secrets: &[PathBuf]) -> Self {
        self.secrets = secrets.to_vec();
        self
    }

    /// `absolu` est-il l'un de ces fichiers, sous quelque nom que ce soit ? Un serveur du réseau n'est pas joint pour le
    /// savoir : là, le nom du fichier et celui de son dossier suffisent.
    fn est_secret(&self, absolu: &Path) -> bool {
        if self.sur_un_autre_serveur(absolu) {
            let fin = |chemin: &Path| {
                let mut noms = chemin
                    .components()
                    .rev()
                    .map(|nom| nom.as_os_str().to_string_lossy().to_lowercase());
                (noms.next(), noms.next())
            };
            return self.secrets.iter().any(|secret| fin(secret) == fin(absolu));
        }
        self.secrets.iter().any(|secret| meme_fichier(secret, absolu))
    }

    /// `dossier` contient-il l'un de ces fichiers ? Un serveur du réseau n'est pas joint pour le savoir.
    pub(crate) fn tient_un_secret(&self, dossier: &Path) -> bool {
        if self.secrets.is_empty() || self.sur_un_autre_serveur(dossier) {
            return false;
        }
        let reel = plus_proche_reel(dossier);
        self.secrets
            .iter()
            .any(|secret| plus_proche_reel(secret).starts_with(&reel))
    }

    /// La même question pendant le parcours d'un dossier, où chaque fichier porte son vrai nom.
    pub(crate) fn secret_trouve(&self, chemin: &Path) -> bool {
        self.secrets
            .iter()
            .any(|secret| secret.file_name() == chemin.file_name())
            && self.est_secret(chemin)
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
        if self.sur_un_autre_serveur(absolu) {
            return Lieu::Reseau;
        }
        match &self.racine {
            None => Lieu::SansWorkspace,
            Some(racine) if plus_proche_reel(absolu).starts_with(racine) => Lieu::Dedans,
            Some(_) => Lieu::Dehors,
        }
    }

    /// Où tombe une écriture à `absolu`, par lui-même ou par ses liens.
    pub fn lieu_d_ecriture(&self, absolu: &Path) -> Lieu {
        let se_lance = |chemin: &Path| se_lance(chemin, self.racine.as_deref());
        if se_lance(absolu) || (!self.sur_un_autre_serveur(absolu) && se_lance(&plus_proche_reel(absolu))) {
            return Lieu::SeLance;
        }
        self.lieu(absolu)
    }

    pub(crate) fn sur_un_autre_serveur(&self, absolu: &Path) -> bool {
        serveur(absolu).is_some_and(|nom| serveur(&self.depart).as_ref() != Some(&nom))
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
        let mut absolu = defait(&self.depart.join(chemin));
        if let Some(rangement) = &self.rangement {
            absolu = rangement.retrouver(&self.depart, absolu);
        }
        if self.est_secret(&absolu) {
            return Err(Echec(format!(
                "Access denied: {saisi} holds Moodix's own secrets. The file tools never read or change it, whatever the user allows."
            )));
        }
        let lieu = self.lieu(&absolu);
        Ok(Chemin { absolu, lieu })
    }

    /// Comment le modèle lit un chemin : relatif dans le Workspace, entier ailleurs ; des `/` partout.
    pub fn afficher(&self, absolu: &Path) -> String {
        let proche = !self.sur_un_autre_serveur(absolu);
        let relatif = self.racine.as_deref().filter(|_| proche).and_then(|racine| {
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
