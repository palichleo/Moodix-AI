//! Se souvenir de ce qu'un appel change sur le disque, pour pouvoir le défaire (`remettre`). Avant chaque écriture et chaque
//! déplacement, l'outil annonce ce qu'il va faire (`Acte`) à la pièce qu'on lui donne (`Temoin`, comme `Vitrine` pour les
//! maquettes), qui le garde ; après, il dit ce qui s'est fait (`Issue`). Un arrêt brutal entre les deux laisse une annonce sans
//! issue : `Acte::constater` la lit alors sur le disque, sans jamais la supposer.
//!
//! Une trace qui ne se garde pas n'arrête jamais un travail : ce fichier « ne pourra pas revenir » (`Perte`).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::couche::Couche;
use crate::workspace::plus_proche_reel;

/// Un contenu plus lourd n'est pas gardé.
pub const CONTENU_MAX: u64 = 10 * 1024 * 1024;
/// Un dossier déplacé qui tient plus que cela ne se compare pas.
pub(crate) const LISTE_MAX: usize = 100_000;
/// Au-delà de tant de fichiers à regarder dans un dossier, c'est le dossier qui est lu, une fois.
const ENSEMBLE: usize = 4;

/// Le contenu d'un fichier : son SHA-256 et sa taille.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Contenu {
    pub empreinte: String,
    pub taille: u64,
}

impl Contenu {
    pub fn de(octets: &[u8]) -> Contenu {
        Contenu {
            empreinte: hex::encode(Sha256::digest(octets)),
            taille: octets.len() as u64,
        }
    }
}

/// Pourquoi un changement ne pourra pas revenir.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Perte {
    /// Plus de `CONTENU_MAX`.
    TropGros,
    /// Il n'a pas pu être gardé (disque plein, fichier illisible).
    PasGarde,
}

/// Ce qu'il y avait à la place d'un fichier écrit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Avant {
    /// Rien : le fichier est neuf.
    Absent,
    Garde(Contenu),
    Perdu(Perte),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Nature {
    Fichier,
    Dossier,
    /// Un lien ou une jonction, jamais suivi.
    Lien,
}

/// Une chose déplacée, telle qu'Axolithe l'a laissée. Un fichier est resté le même si sa taille l'est et que sa date ou son
/// contenu l'est aussi : une date changée seule ne dit rien. Un dossier, si les noms et les tailles de tout ce qu'il contient
/// n'ont pas bougé.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Etat {
    pub nature: Nature,
    /// Les octets d'un fichier, ou combien de choses un dossier contient.
    pub taille: u64,
    /// La date d'un fichier, en microsecondes : plus fine, le JSON d'Axolithe (des nombres de JavaScript) l'arrondirait.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<u64>,
    /// D'un fichier, son contenu, quand il a été lu ; d'un dossier, sa liste ; d'un lien, où il mène.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub empreinte: Option<String>,
}

/// Ce qu'un dossier contient, trié : chaque chose par son chemin depuis lui, avec la taille d'un fichier.
pub(crate) type Liste = Vec<(PathBuf, Option<u64>)>;

/// Un fichier qui n'est pas sur cet ordinateur (OneDrive, une archive) : le lire le ferait revenir.
#[cfg_attr(not(windows), expect(unused_variables, reason = "seul Windows le dit"))]
fn est_ailleurs(infos: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt as _;
        const OFFLINE: u32 = 0x1000;
        const RECALL_ON_OPEN: u32 = 0x4_0000;
        const RECALL_ON_DATA_ACCESS: u32 = 0x40_0000;
        infos.file_attributes() & (OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS) != 0
    }
    #[cfg(not(windows))]
    false
}

/// Tout ce que `dossier` contient, sans suivre aucun lien ; rien au-delà de `max`.
pub(crate) fn lister(dossier: &Path, max: usize) -> io::Result<Option<Liste>> {
    let mut tout = Vec::new();
    let mut a_lire = vec![PathBuf::new()];
    while let Some(ici) = a_lire.pop() {
        for entree in fs::read_dir(dossier.join(&ici))? {
            let entree = entree?;
            let relatif = ici.join(entree.file_name());
            let infos = entree.metadata()?;
            if tout.len() >= max {
                return Ok(None);
            }
            if infos.is_dir() && !infos.is_symlink() {
                a_lire.push(relatif.clone());
                tout.push((relatif, None));
            } else {
                tout.push((relatif, Some(infos.len())));
            }
        }
    }
    tout.sort();
    Ok(Some(tout))
}

impl Etat {
    /// Sans rien lire de ce qu'il y a dedans.
    pub(crate) fn leger(chemin: &Path) -> io::Result<Etat> {
        Etat::d_apres(chemin, &fs::symlink_metadata(chemin)?)
    }

    /// … d'après ce que le système en a déjà dit, aucun lien suivi.
    fn d_apres(chemin: &Path, infos: &fs::Metadata) -> io::Result<Etat> {
        let mut etat = Etat {
            nature: Nature::Dossier,
            taille: 0,
            date: None,
            empreinte: None,
        };
        if infos.is_symlink() {
            etat.nature = Nature::Lien;
            etat.empreinte = Some(fs::read_link(chemin)?.to_string_lossy().into_owned());
        } else if !infos.is_dir() {
            etat.nature = Nature::Fichier;
            etat.taille = infos.len();
            etat.date = infos
                .modified()
                .ok()
                .and_then(|date| date.duration_since(UNIX_EPOCH).ok())
                .and_then(|date| u64::try_from(date.as_micros()).ok());
        }
        Ok(etat)
    }

    /// `reste` : ce qui peut encore être lu des contenus pour cette liste, en octets.
    pub(crate) fn lire(chemin: &Path, reste: &mut u64) -> io::Result<Etat> {
        let infos = fs::symlink_metadata(chemin)?;
        let mut etat = Etat::d_apres(chemin, &infos)?;
        match etat.nature {
            Nature::Lien => {}
            Nature::Dossier => {
                if let Some(liste) = lister(chemin, LISTE_MAX)? {
                    etat.taille = liste.len() as u64;
                    etat.empreinte = Some(empreinte_de(&liste));
                }
            }
            Nature::Fichier => {
                if etat.taille <= CONTENU_MAX && etat.taille <= *reste && !est_ailleurs(&infos) {
                    *reste -= etat.taille;
                    // Tenu par un autre programme, il ne se lit pas : sa date dira s'il a changé.
                    etat.empreinte = fs::read(chemin).ok().map(|octets| Contenu::de(&octets).empreinte);
                }
            }
        }
        Ok(etat)
    }

    /// Celui d'un fichier dont on connaît le contenu, sans sa date.
    pub(crate) fn du_contenu(contenu: &Contenu) -> Etat {
        Etat {
            nature: Nature::Fichier,
            taille: contenu.taille,
            date: None,
            empreinte: Some(contenu.empreinte.clone()),
        }
    }
}

/// Ce qu'un regard peut encore lire, pour ne jamais faire attendre une réponse : des octets, et des choses dans des dossiers.
#[derive(Debug, Clone, Copy)]
pub struct Reste {
    pub octets: u64,
    pub choses: usize,
}

/// Ce qu'un regard dit de ce qu'on savait d'un endroit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Revu {
    Pareil,
    /// Le même contenu, sous une autre date.
    Redate(Etat),
    /// Changé ; rien : il n'y est plus.
    Autre(Option<Etat>),
    /// Pas pu être regardé, ou trop long à lire.
    Inconnu,
}

/// Ce qu'est devenu ce qu'on savait de chacun de ces endroits (rien : il n'y était pas). La taille et la date d'abord ; un
/// contenu n'est relu que si l'une des deux a bougé.
pub fn revoir(connus: &[(&Path, Option<&Etat>)], reste: &mut Reste) -> Vec<Revu> {
    // Mille fichiers dans douze dossiers : douze questions au système, pas mille.
    let mut par_dossier: HashMap<&Path, usize> = HashMap::new();
    for dossier in connus.iter().filter_map(|(chemin, _)| chemin.parent()) {
        *par_dossier.entry(dossier).or_default() += 1;
    }
    let voulus: HashSet<&Path> = connus.iter().map(|(chemin, _)| *chemin).collect();
    let mut vus: HashMap<PathBuf, Etat> = HashMap::new();
    for (dossier, _) in par_dossier.into_iter().filter(|(_, combien)| *combien > ENSEMBLE) {
        for entree in fs::read_dir(dossier).into_iter().flatten().flatten() {
            let chemin = dossier.join(entree.file_name());
            if voulus.contains(chemin.as_path())
                && let Ok(etat) = entree.metadata().and_then(|infos| Etat::d_apres(&chemin, &infos))
            {
                vus.insert(chemin, etat);
            }
        }
    }
    connus
        .iter()
        .map(|(chemin, connu)| {
            let ici = vus.remove(*chemin).map_or_else(|| Etat::leger(chemin), Ok);
            revoir_un(chemin, ici, *connu, reste)
        })
        .collect()
}

fn revoir_un(chemin: &Path, ici: io::Result<Etat>, connu: Option<&Etat>, reste: &mut Reste) -> Revu {
    let ici = match ici {
        Ok(ici) => ici,
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
            return if connu.is_none() {
                Revu::Pareil
            } else {
                Revu::Autre(None)
            };
        }
        Err(_) => return Revu::Inconnu,
    };
    let meme_nature = connu.is_some_and(|connu| connu.nature == ici.nature);
    match ici.nature {
        Nature::Lien if connu == Some(&ici) => Revu::Pareil,
        Nature::Lien => Revu::Autre(Some(ici)),
        Nature::Dossier => {
            let Ok(Some(liste)) = lister(chemin, reste.choses) else {
                return Revu::Inconnu;
            };
            reste.choses -= liste.len();
            let ici = Etat {
                taille: liste.len() as u64,
                empreinte: Some(empreinte_de(&liste)),
                ..ici
            };
            if connu == Some(&ici) {
                Revu::Pareil
            } else {
                Revu::Autre(Some(ici))
            }
        }
        Nature::Fichier => {
            let connu = connu.filter(|_| meme_nature);
            if connu.is_some_and(|connu| connu.taille == ici.taille && connu.date.is_some() && connu.date == ici.date) {
                return Revu::Pareil;
            }
            // Trop lourd pour être lu : sa taille et sa date le diront encore.
            let Ok(ici) = Etat::lire(chemin, &mut reste.octets) else {
                return Revu::Inconnu;
            };
            let meme = ici.empreinte.is_some() && connu.is_some_and(|connu| connu.empreinte == ici.empreinte);
            if meme {
                Revu::Redate(ici)
            } else {
                Revu::Autre(Some(ici))
            }
        }
    }
}

pub(crate) fn empreinte_de(liste: &[(PathBuf, Option<u64>)]) -> String {
    let mut hacheur = Sha256::new();
    for (chemin, taille) in liste {
        hacheur.update(chemin.as_os_str().as_encoded_bytes());
        hacheur.update([0]);
        hacheur.update(taille.map_or_else(|| "/".into(), |taille| taille.to_string()));
        hacheur.update([0]);
    }
    hex::encode(hacheur.finalize())
}

/// Un changement du disque. Ses chemins sont réels, liens suivis ; `dit` : tels que le modèle les lit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "genre", rename_all = "kebab-case")]
pub enum Acte {
    Ecrit {
        chemin: PathBuf,
        dit: String,
        avant: Avant,
        apres: Contenu,
        /// Les dossiers créés pour lui, le plus haut d'abord.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        dossiers: Vec<PathBuf>,
    },
    /// Déjà comme il fallait : une commande avait remis ou retiré le fichier d'elle-même (`remettre` seulement).
    Rien { chemin: PathBuf, dit: String },
    /// Un fichier retiré (`remettre` seulement : aucun outil n'efface), son contenu gardé.
    Retire {
        chemin: PathBuf,
        dit: String,
        contenu: Contenu,
    },
    Deplace {
        de: PathBuf,
        vers: PathBuf,
        dit: [String; 2],
        /// Ce qui part, vu avant ; rien quand il n'était pas encore là (a → b puis b → c dans la même liste).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        etat: Option<Etat>,
    },
}

/// Ce qu'un acte a laissé.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Arrivee {
    /// Rien : il n'a pas pu être regardé.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub etat: Option<Etat>,
    /// D'un déplacement, les dossiers créés pour lui, le plus haut d'abord. Vus en le faisant : dans une même liste, un dossier peut partir avant
    /// qu'un autre du même nom se crée.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dossiers: Vec<PathBuf>,
}

/// Ce qu'un acte annoncé est devenu.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Issue {
    /// Fait, et ce qu'il a laissé, quand on l'a regardé.
    Fait(Option<Arrivee>),
    PasFait,
    /// Coupé au milieu, ou changé depuis par autre chose : personne ne peut le dire.
    Inconnu,
}

impl Acte {
    /// Où est maintenant ce qu'il a changé.
    pub fn place(&self) -> &Path {
        match self {
            Acte::Ecrit { chemin, .. } | Acte::Retire { chemin, .. } | Acte::Rien { chemin, .. } => chemin,
            Acte::Deplace { vers, .. } => vers,
        }
    }

    /// Sa place, telle que le modèle la lit.
    pub fn dit(&self) -> &str {
        match self {
            Acte::Ecrit { dit, .. } | Acte::Retire { dit, .. } | Acte::Rien { dit, .. } => dit,
            Acte::Deplace { dit, .. } => &dit[1],
        }
    }

    /// Les dossiers créés pour lui ; ceux d'un déplacement sont dans son `arrivee`.
    pub fn dossiers<'a>(&'a self, arrivee: Option<&'a Arrivee>) -> &'a [PathBuf] {
        match self {
            Acte::Ecrit { dossiers, .. } => dossiers,
            Acte::Deplace { .. } => arrivee.map_or(&[], |arrivee| &arrivee.dossiers),
            Acte::Retire { .. } | Acte::Rien { .. } => &[],
        }
    }

    /// Les contenus gardés sans lesquels il ne se défait pas, ni ne se refait.
    pub fn contenus(&self) -> Vec<&Contenu> {
        match self {
            Acte::Ecrit {
                avant: Avant::Garde(avant),
                apres,
                ..
            } => vec![avant, apres],
            Acte::Ecrit { apres, .. } => vec![apres],
            Acte::Retire { contenu, .. } => vec![contenu],
            Acte::Deplace { .. } | Acte::Rien { .. } => Vec::new(),
        }
    }

    /// Ce qu'il a laissé à sa place, d'après ce qu'on en sait ; rien : il n'y a rien laissé, ou on n'en sait rien.
    pub fn a_laisse(&self, arrivee: Option<&Arrivee>) -> Option<Etat> {
        let vu = arrivee.and_then(|arrivee| arrivee.etat.clone());
        match self {
            Acte::Ecrit { apres, .. } => vu.or_else(|| Some(Etat::du_contenu(apres))),
            Acte::Deplace { .. } => vu,
            Acte::Retire { .. } | Acte::Rien { .. } => None,
        }
    }

    /// Le disque d'un de ses fichiers n'est pas là : ce qu'il est devenu se lira quand il reviendra. Ailleurs que sous Windows, un
    /// disque débranché n'emporte qu'un dossier : celui où l'écriture se faisait, et qui existait avant elle, n'est plus là.
    pub fn disque_absent(&self) -> bool {
        match self {
            Acte::Deplace { de, vers, .. } => disque_absent(de) || disque_absent(vers),
            Acte::Ecrit { chemin, dossiers, .. } => {
                let neuf = dossiers.first().unwrap_or(chemin);
                neuf.parent().is_some_and(introuvable)
            }
            Acte::Retire { .. } | Acte::Rien { .. } => disque_absent(self.place()),
        }
    }

    /// Ce qu'il est devenu, d'après le disque seul : son annonce n'a pas eu de suite, ou il a échoué en route.
    pub fn constater(&self) -> Issue {
        let contenu = |chemin: &Path, voulu: &Contenu| {
            fs::metadata(chemin).is_ok_and(|infos| infos.is_file() && infos.len() == voulu.taille)
                && fs::read(chemin).is_ok_and(|octets| Contenu::de(&octets) == *voulu)
        };
        match self {
            Acte::Ecrit {
                chemin, avant, apres, ..
            } => match avant {
                _ if contenu(chemin, apres) => Issue::Fait(None),
                Avant::Absent if absent(chemin) => Issue::PasFait,
                Avant::Garde(avant) if contenu(chemin, avant) => Issue::PasFait,
                Avant::Absent | Avant::Garde(_) | Avant::Perdu(_) => Issue::Inconnu,
            },
            Acte::Rien { .. } => Issue::Fait(None),
            Acte::Retire { chemin, .. } if absent(chemin) => Issue::Fait(None),
            Acte::Retire {
                chemin, contenu: garde, ..
            } if contenu(chemin, garde) => Issue::PasFait,
            Acte::Retire { .. } => Issue::Inconnu,
            Acte::Deplace { de, vers, etat, .. } => {
                // Une copie vers un autre disque, coupée avant de prendre son nom : la chose est restée à sa place.
                if let Some(copie) = crate::deplacer::copie_de(de, vers) {
                    let _ = fs::remove_file(copie);
                }
                let (reste, arrive) = (Etat::leger(de).ok(), Etat::leger(vers).ok());
                let mut a_lire = CONTENU_MAX;
                match (reste, arrive) {
                    // Toujours à sa place : renommer se fait d'un coup, ou pas du tout.
                    (Some(_), None) => Issue::PasFait,
                    (Some(reste), Some(_)) if etat.as_ref() == Some(&reste) => Issue::PasFait,
                    (None, Some(arrive)) if etat.as_ref() == Some(&arrive) => Issue::Fait(Some(Arrivee {
                        etat: Etat::lire(vers, &mut a_lire).ok(),
                        dossiers: Vec::new(),
                    })),
                    (_, _) => Issue::Inconnu,
                }
            }
        }
    }
}

fn introuvable(chemin: &Path) -> bool {
    matches!(fs::symlink_metadata(chemin), Err(erreur) if erreur.kind() == io::ErrorKind::NotFound)
}

/// Le disque de `chemin` n'est pas là (débranché) : rien de ce qu'il porte ne peut être dit.
pub(crate) fn disque_absent(chemin: &Path) -> bool {
    chemin.has_root() && chemin.ancestors().last().is_some_and(introuvable)
}

/// Rien à `chemin`, et le système le dit clairement.
pub(crate) fn absent(chemin: &Path) -> bool {
    introuvable(chemin) && !disque_absent(chemin)
}

/// Des actes annoncés ; `finir` dit ce que chacun est devenu, dans l'ordre. Lâchée sans le dire, l'annonce reste sans issue.
pub struct Annonce {
    /// Tout ce qu'il faut pour les défaire est sur le disque.
    pub sure: bool,
    finir: Box<dyn FnOnce(Vec<Issue>) + Send>,
}

impl Annonce {
    pub fn new(sure: bool, finir: impl FnOnce(Vec<Issue>) + Send + 'static) -> Annonce {
        Annonce {
            sure,
            finir: Box::new(finir),
        }
    }

    pub fn finir(self, issues: Vec<Issue>) {
        (self.finir)(issues);
    }
}

/// Qui garde ce qu'un appel change. Une trace qui ne se garde pas ne rend jamais d'erreur : elle le note, et le travail
/// continue.
pub trait Temoin: Send + Sync {
    /// `actes` vont se faire ; `contenu` : ce que l'écriture remplace, ou ce qui est retiré, à garder avec elle.
    fn annoncer(&self, actes: Vec<Acte>, contenu: Option<&[u8]>) -> Annonce;
    /// Une commande part : ce qu'elle change n'est pas suivi, sauf dans ce que cette réponse avait déjà changé. À appeler
    /// quand elle est finie, de quelque façon que ce soit : regarde alors ce qu'elle en a laissé.
    fn commande(&self) -> Box<dyn FnOnce() + Send>;
}

/// Qui suit une écriture, et comment elle se dit au modèle.
#[derive(Clone, Copy, Default)]
pub(crate) struct Suivi<'a> {
    pub temoin: Option<&'a dyn Temoin>,
    pub dit: &'a str,
}

/// Fait `ecrire`, qui met `octets` dans `chemin`, avec sa trace.
pub(crate) fn suivre(
    chemin: &Path,
    octets: &[u8],
    suivi: Suivi<'_>,
    ecrire: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let Some(temoin) = suivi.temoin else {
        return ecrire();
    };
    let reel = plus_proche_reel(chemin);
    let mut ancien = None;
    let avant = match fs::metadata(&reel) {
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Avant::Absent,
        Ok(infos) if infos.len() > CONTENU_MAX => Avant::Perdu(Perte::TropGros),
        Ok(_) => match fs::read(&reel) {
            // Rien ne change : rien à défaire.
            Ok(lu) if lu == octets => return ecrire(),
            Ok(lu) => {
                let garde = Avant::Garde(Contenu::de(&lu));
                ancien = Some(lu);
                garde
            }
            Err(_) => Avant::Perdu(Perte::PasGarde),
        },
        Err(_) => Avant::Perdu(Perte::PasGarde),
    };
    let apres = Contenu::de(octets);
    let acte = Acte::Ecrit {
        dossiers: Couche::default().dossiers_manquants(&reel),
        chemin: reel.clone(),
        dit: suivi.dit.to_owned(),
        avant,
        apres: apres.clone(),
    };
    let vu = Etat::leger(&reel).ok();
    let annonce = temoin.annoncer(vec![acte.clone()], ancien.as_deref());
    let fait = ecrire();
    annonce.finir(vec![match &fait {
        // Sa date avec : une commande qui n'y touche pas ne le fera pas relire.
        Ok(()) => Issue::Fait(Some(Arrivee {
            etat: Etat::leger(&reel).ok().map(|etat| Etat {
                empreinte: Some(apres.empreinte),
                ..etat
            }),
            dossiers: Vec::new(),
        })),
        // Refusé d'emblée : personne n'y a touché.
        Err(_) if Etat::leger(&reel).ok() == vu => Issue::PasFait,
        Err(_) => acte.constater(),
    }]);
    fait
}
