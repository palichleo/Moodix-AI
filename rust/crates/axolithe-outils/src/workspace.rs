//! Le Workspace : le dossier de l'ordinateur que l'agent lit et modifie (Agentix, `tools/workspace.rs`). Un chemin
//! s'y résout ; ce qui compte est où il tombe vraiment : un `..` ou un lien qui mène ailleurs est « dehors ». Sans
//! Workspace, l'agent travaille sur tout l'ordinateur.
//!
//! Agentix refusait tout chemin hors de son dossier. Axolithe le permet et le dit (`Lieu`) : lire reste libre partout,
//! une écriture hors du Workspace demande l'accord (`accord`). Un chemin du réseau (`\\serveur\partage`) mène ailleurs que
//! sur cet ordinateur : le suivre, c'est déjà joindre ce serveur. Il se situe donc sans être touché.
//!
//! Où mène un chemin et ce qu'on a le droit d'y faire ne se décide qu'ici (`situer`) ; `accord::Contexte::obtenir_a` le demande,
//! puis regarde de nouveau, juste avant le geste (`detourne`). Aucun outil ne garde sa propre façon de faire.

use std::ffi::OsStr;
use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::Arc;

use axolithe_core::fichiers::meme_fichier;
use axolithe_core::{Code, Probleme};

use crate::dossiers::Rangement;
use crate::empreintes::Empreintes;
use crate::lances::{parties, se_lance};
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
    /// Où que ce soit, là où un autre programme lance de lui-même ce qu'il trouve (`.git`, `.vscode`…, `lances`), ou dans ce
    /// qu'Axolithe lance lui-même. D'une écriture seulement.
    SeLance,
}

/// Ce qu'on veut faire d'un chemin. Écrire compte aussi ce qui se lancerait tout seul.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Usage {
    Lire,
    Ecrire,
}

/// Un chemin résolu : tel que le modèle l'a voulu (les `..` défaits, les liens gardés) et où il tombe.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chemin {
    pub absolu: PathBuf,
    /// Là où il mène, ses liens suivis. Sur un autre serveur du réseau, qui n'est pas joint : `absolu`.
    pub reel: PathBuf,
    pub lieu: Lieu,
    /// Il se regarde sans accord : il n'est pas sur un autre serveur du réseau.
    pub proche: bool,
    usage: Usage,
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
    /// Les fichiers qu'aucun outil n'ouvre, quel que soit l'accord : les clés d'Axolithe.
    secrets: Vec<PathBuf>,
    /// Ce qu'Axolithe lance lui-même, ou lit pour savoir ce qui est permis : écrire là se demande toujours (`SeLance`).
    d_axolithe: Vec<PathBuf>,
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

/// Deux chemins réels sont-ils le même endroit ? Un nom qui n'existait pas encore garde les majuscules et les points de fin que
/// le modèle lui a donnés ; Windows, non.
pub(crate) fn meme_endroit(un: &Path, autre: &Path) -> bool {
    un == autre || (cfg!(windows) && parties(un) == parties(autre))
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

/// `chemin`, ses noms courts de Windows (« PROGRA~1 ») dits en entier : un même endroit n'a qu'une écriture. Un lien reste
/// lui-même ; ce qui n'existe pas et un serveur du réseau aussi.
pub(crate) fn noms_longs(chemin: PathBuf) -> PathBuf {
    let court = |nom: &OsStr| nom.to_string_lossy().contains('~');
    if !cfg!(windows) || !court(chemin.as_os_str()) || serveur(&chemin).is_some() {
        return chemin;
    }
    let mut long = PathBuf::new();
    for partie in chemin.components() {
        let ici = long.join(partie);
        let abrege = matches!(partie, Component::Normal(nom) if court(nom)) && fs::read_link(&ici).is_err();
        let entier = if abrege { ici.canonicalize().ok() } else { None };
        match entier.as_deref().and_then(Path::file_name) {
            Some(nom) => long.push(nom),
            None => long = ici,
        }
    }
    long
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
            d_axolithe: Vec::new(),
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
            d_axolithe: Vec::new(),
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

    /// … et à lui rendre après un arrêt d'Axolithe.
    pub fn connaitre(&self, connues: &[(String, u64)]) {
        self.empreintes.connaitre(connues);
    }

    /// Avec les fichiers qu'aucun outil n'ouvre.
    pub fn avec_secrets(mut self, secrets: &[PathBuf]) -> Self {
        self.secrets = secrets.to_vec();
        self
    }

    /// Avec les fichiers et les dossiers du programme d'Axolithe.
    pub fn avec_axolithe(mut self, siens: &[PathBuf]) -> Self {
        self.d_axolithe = siens
            .iter()
            .flat_map(|sien| [sien.clone(), plus_proche_reel(sien)])
            .collect();
        self
    }

    /// `absolu` est-il l'un de ces fichiers, sous quelque nom que ce soit ? Un serveur du réseau n'est pas joint pour le
    /// savoir : là, le nom du fichier et celui de son dossier suffisent.
    pub(crate) fn est_secret(&self, absolu: &Path) -> bool {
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

    /// Où écrire `absolu`, dont voici le `contenu` : là, sauf un fichier sans dossier parmi les travaux.
    pub(crate) fn placer(&self, absolu: PathBuf, contenu: &str) -> Chemin {
        self.a_ecrire(match &self.rangement {
            Some(rangement) => rangement.placer(&self.depart, absolu, contenu),
            None => absolu,
        })
    }

    pub fn racine(&self) -> Option<&Path> {
        self.racine.as_deref()
    }

    /// Le dossier d'où partent les chemins relatifs, et où une commande tourne par défaut.
    pub fn depart(&self) -> &Path {
        &self.depart
    }

    /// Où mène `absolu`, et ce que cela demande pour cet usage : la seule règle.
    fn situer(&self, absolu: PathBuf, usage: Usage) -> Chemin {
        let proche = !self.sur_un_autre_serveur(&absolu);
        let reel = if proche {
            plus_proche_reel(&absolu)
        } else {
            absolu.clone()
        };
        let lieu = match &self.racine {
            _ if usage == Usage::Ecrire && (self.se_lance(&absolu) || self.se_lance(&reel)) => Lieu::SeLance,
            _ if !proche => Lieu::Reseau,
            None => Lieu::SansWorkspace,
            Some(racine) if reel.starts_with(racine) => Lieu::Dedans,
            Some(_) => Lieu::Dehors,
        };
        Chemin {
            absolu,
            reel,
            lieu,
            proche,
            usage,
        }
    }

    pub(crate) fn a_lire(&self, absolu: PathBuf) -> Chemin {
        self.situer(absolu, Usage::Lire)
    }

    /// Où tombe une écriture à `absolu`, par lui-même ou par ses liens.
    pub(crate) fn a_ecrire(&self, absolu: PathBuf) -> Chemin {
        self.situer(absolu, Usage::Ecrire)
    }

    pub fn lieu(&self, absolu: &Path) -> Lieu {
        self.a_lire(absolu.to_owned()).lieu
    }

    pub fn lieu_d_ecriture(&self, absolu: &Path) -> Lieu {
        self.a_ecrire(absolu.to_owned()).lieu
    }

    /// Un autre programme, ou Axolithe, lancerait-il de lui-même ce qui serait écrit là ?
    pub(crate) fn se_lance(&self, chemin: &Path) -> bool {
        let d_axolithe = |sien: &PathBuf| parties(chemin).starts_with(&parties(sien));
        se_lance(chemin, self.racine.as_deref()) || self.d_axolithe.iter().any(d_axolithe)
    }

    /// `chemin`, regardé de nouveau juste avant le geste : rien s'il mène toujours là où il a été jugé, sinon où il mène
    /// maintenant. Un dossier a pu devenir un lien pendant que la question était à l'écran.
    pub(crate) fn detourne(&self, chemin: &Chemin) -> Result<Option<Chemin>, Echec> {
        self.refuser_un_secret(&chemin.absolu, &self.afficher(&chemin.absolu))?;
        let ici = self.situer(chemin.absolu.clone(), chemin.usage);
        let pareil = ici.lieu == chemin.lieu && meme_endroit(&ici.reel, &chemin.reel);
        Ok((!pareil).then_some(ici))
    }

    fn refuser_un_secret(&self, absolu: &Path, saisi: &str) -> Result<(), Echec> {
        if self.est_secret(absolu) {
            return Err(Echec(format!(
                "Access denied: {saisi} holds Axolithe's own secrets. The file tools never read or change it, whatever the user allows."
            )));
        }
        Ok(())
    }

    pub(crate) fn sur_un_autre_serveur(&self, absolu: &Path) -> bool {
        serveur(absolu).is_some_and(|nom| serveur(&self.depart).as_ref() != Some(&nom))
    }

    /// Le chemin que le modèle a écrit, à lire.
    pub fn resoudre(&self, saisi: &str) -> Result<Chemin, Echec> {
        Ok(self.a_lire(self.entier(saisi)?))
    }

    /// Le chemin entier que le modèle a écrit : relatif, il part du Workspace. Jamais l'un des secrets d'Axolithe.
    pub(crate) fn entier(&self, saisi: &str) -> Result<PathBuf, Echec> {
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
        let mut absolu = noms_longs(defait(&self.depart.join(chemin)));
        if let Some(rangement) = &self.rangement {
            absolu = rangement.retrouver(&self.depart, absolu);
        }
        self.refuser_un_secret(&absolu, saisi)?;
        Ok(absolu)
    }

    /// Comment une demande d'accord nomme `chemin` : tel que le modèle l'a écrit, ou l'endroit où il mène quand un lien l'y conduit.
    pub(crate) fn dit(&self, saisi: &str, chemin: &Chemin) -> String {
        self.nommer(saisi, &chemin.absolu, &chemin.reel)
    }

    /// … `saisi` valant `absolu`, qui mène à `reel`.
    pub(crate) fn nommer(&self, saisi: &str, absolu: &Path, reel: &Path) -> String {
        if meme_endroit(absolu, reel) {
            saisi.to_owned()
        } else {
            self.afficher(reel)
        }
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
