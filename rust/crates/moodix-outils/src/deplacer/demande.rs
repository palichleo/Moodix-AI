//! La demande d'accord d'une liste de déplacements : les endroits qu'elle touche, et ce qui n'y bougera pas, vu d'avance en
//! jouant la liste, dans l'ordre, sur un disque imaginé (`couche`). Un serveur du réseau n'est pas joint avant l'accord : là,
//! rien n'est prévu.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use super::{Saute, Voulu, juger};
use crate::changements::Nature;
use crate::couche::{Couche, cle};
use crate::workspace::{Lieu, Workspace, meme_endroit};

/// Ce qu'une liste de déplacements dit d'elle-même avec sa demande.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Deplacements {
    /// Tous les endroits qu'elle touche, le plus exigeant d'abord : l'accord doit valoir pour chacun.
    pub endroits: Vec<(PathBuf, Lieu)>,
    pub total: usize,
    /// Combien de ces départs sont des dossiers.
    pub dossiers: usize,
    /// Ce qui ne bougera pas : l'arrivée est prise, le départ n'existe pas, une règle ou le système le refuse.
    pub pris: usize,
    pub absents: usize,
    pub refuses: usize,
    /// Le plus petit dossier qui contient tous les départs et toutes les arrivées ; jamais la racine d'un disque.
    pub dossier: Option<PathBuf>,
}

/// La demande d'une liste, et ce que chacun de ses déplacements donnerait ; rien pour un serveur du réseau, jamais joint.
/// `lus` : les déplacements voulus, ou la règle qui les refuse.
pub(super) fn prevoir(
    workspace: &Workspace,
    lus: &[Result<Voulu, Saute>],
) -> (Deplacements, Option<Vec<Result<(), Saute>>>) {
    let mut couche = Couche::default();
    let mut endroits = Endroits::new(workspace);
    let mut dossiers = 0;
    let prevus: Vec<Result<(), Saute>> = lus
        .iter()
        .map(|lu| {
            let voulu = lu.as_ref().map_err(Saute::clone)?;
            // Vus tels que la liste les trouvera : ce qu'elle a déjà déplacé a pu changer où mène un chemin.
            if endroits.noter(&couche, voulu) {
                return Ok(());
            }
            let dossier = couche.leger(&voulu.de).is_ok_and(|etat| etat.nature == Nature::Dossier);
            dossiers += usize::from(dossier);
            juger(&couche, voulu)?;
            couche.part(&voulu.de)?;
            if couche.leger(&voulu.de)?.nature != Nature::Fichier {
                endroits.reels.clear();
            }
            couche.deplacer(&voulu.de, &voulu.vers);
            Ok(())
        })
        .collect();
    let voulus: Vec<&Voulu> = lus.iter().flatten().collect();
    let mut demande = Deplacements {
        endroits: endroits.du_plus_exigeant(),
        total: lus.len(),
        dossier: commun(&voulus),
        ..Deplacements::default()
    };
    if demande.endroits.iter().any(|(_, lieu)| *lieu == Lieu::Reseau) {
        return (demande, None);
    }
    demande.dossiers = dossiers;
    for saute in prevus.iter().filter_map(|prevu| prevu.as_ref().err()) {
        *match saute {
            Saute::Prise | Saute::SousUnFichier => &mut demande.pris,
            Saute::Absent => &mut demande.absents,
            Saute::MemePlace
            | Saute::DansLuiMeme
            | Saute::AutreDisque
            | Saute::Arrete
            | Saute::Refuse(_)
            | Saute::Systeme(_) => &mut demande.refuses,
        } += 1;
    }
    (demande, Some(prevus))
}

/// Le plus petit dossier qui contient tout, tel que le premier chemin l'écrit.
fn commun(voulus: &[&Voulu]) -> Option<PathBuf> {
    let mut parents = voulus
        .iter()
        .flat_map(|voulu| [&voulu.de, &voulu.vers])
        .map(|chemin| chemin.parent());
    let mut commun = parents.next()??.to_owned();
    let mut sienne = cle(&commun);
    for parent in parents {
        let parent = cle(parent?);
        while !parent.starts_with(&sienne) {
            if !commun.pop() || !sienne.pop() {
                return None;
            }
        }
    }
    commun.parent().is_some().then_some(commun)
}

/// Une ligne, sans ce qui en ferait une autre.
pub(super) fn en_ligne(texte: &str) -> String {
    texte.trim().replace(char::is_control, " ")
}

/// Les lignes de la demande, « départ  →  arrivée », depuis `dossier` quand il y en a un. Ce qu'une règle refuse se dit comme le
/// modèle l'a écrit (`ecrits`).
pub(super) fn lignes(
    lus: &[Result<Voulu, Saute>],
    ecrits: impl Iterator<Item = [String; 2]>,
    dossier: Option<&Path>,
) -> String {
    let depuis = |chemin: &Path| {
        let relatif = dossier.and_then(|dossier| {
            let dedans = cle(chemin).starts_with(cle(dossier));
            dedans.then(|| {
                chemin
                    .components()
                    .skip(dossier.components().count())
                    .collect::<PathBuf>()
            })
        });
        en_ligne(&relatif.as_deref().unwrap_or(chemin).to_string_lossy())
    };
    let lignes: Vec<String> = lus
        .iter()
        .zip(ecrits)
        .map(|(lu, [de, vers])| match lu {
            Ok(voulu) => format!("{}  →  {}", depuis(&voulu.de), depuis(&voulu.vers)),
            Err(_) => format!("{}  →  {}", en_ligne(&de), en_ligne(&vers)),
        })
        .collect();
    lignes.join("\n")
}

/// Les endroits de `voulu`, sur le vrai disque, à l'instant : sont-ils tous parmi `accordes` ?
pub(super) fn encore_permis(workspace: &Workspace, voulu: &Voulu, accordes: &[(PathBuf, Lieu)]) -> bool {
    let mut endroits = Endroits::new(workspace);
    endroits.noter(&Couche::default(), voulu);
    endroits.notes.iter().all(|(ici, lieu)| {
        accordes
            .iter()
            .any(|(accorde, le_sien)| lieu == le_sien && meme_endroit(ici, accorde))
    })
}

/// Les endroits que la liste touche, chacun une fois : le dossier de chaque départ et de chaque arrivée, et ce qui s'y lancerait
/// tout seul.
struct Endroits<'a> {
    workspace: &'a Workspace,
    /// Où mène vraiment chaque dossier déjà vu ; à oublier quand la liste déplace un dossier ou un lien.
    reels: HashMap<PathBuf, (PathBuf, Lieu)>,
    vus: HashSet<PathBuf>,
    notes: Vec<(PathBuf, Lieu)>,
}

impl<'a> Endroits<'a> {
    fn new(workspace: &'a Workspace) -> Self {
        Self {
            workspace,
            reels: HashMap::new(),
            vus: HashSet::new(),
            notes: Vec::new(),
        }
    }

    fn un(&mut self, chemin: PathBuf, lieu: Lieu) {
        if self.vus.insert(chemin.clone()) {
            self.notes.push((chemin, lieu));
        }
    }

    /// Note ceux de `voulu`, sur le disque tel que `couche` l'imagine. Vrai : l'un d'eux est sur un serveur du réseau, qui n'est
    /// pas joint.
    fn noter(&mut self, couche: &Couche, voulu: &Voulu) -> bool {
        let workspace = self.workspace;
        let mut du_reseau = false;
        for chemin in [&voulu.de, &voulu.vers] {
            // C'est le nom qui change de place, pas ce qu'il désigne : le dossier où il est compte, jamais son lien suivi.
            let parent = chemin.parent().unwrap_or(chemin);
            let (reel, lieu) = self
                .reels
                .entry(parent.to_owned())
                .or_insert_with(|| {
                    let suivi = if workspace.sur_un_autre_serveur(parent) {
                        parent.to_owned()
                    } else {
                        couche.suivre(parent)
                    };
                    let dossier = workspace.a_lire(suivi);
                    (dossier.reel, dossier.lieu)
                })
                .clone();
            du_reseau |= lieu == Lieu::Reseau;
            let entier = chemin.file_name().map_or_else(|| reel.clone(), |nom| reel.join(nom));
            if workspace.se_lance(chemin) || workspace.se_lance(&entier) {
                self.un(entier, Lieu::SeLance);
            } else {
                self.un(reel, lieu);
            }
        }
        // Un dossier emporte ce qu'il contient : `x/settings.json` ne se lance pas, `.claude/settings.json` si.
        if !du_reseau && couche.leger(&voulu.de).is_ok_and(|etat| etat.nature == Nature::Dossier) {
            match couche.lister(&voulu.de) {
                Ok(Some(liste)) => {
                    for (relatif, _) in liste {
                        let (avant, apres) = (voulu.de.join(&relatif), voulu.vers.join(&relatif));
                        if workspace.se_lance(&apres) && !workspace.se_lance(&avant) {
                            self.un(apres, Lieu::SeLance);
                        }
                    }
                }
                // Trop grand, ou fermé : dans le doute, il se demande.
                Ok(None) | Err(_) => self.un(voulu.vers.clone(), Lieu::SeLance),
            }
        }
        du_reseau
    }

    /// Tous, du plus exigeant au moins exigeant.
    fn du_plus_exigeant(mut self) -> Vec<(PathBuf, Lieu)> {
        self.notes.sort_by_key(|(_, lieu)| std::cmp::Reverse(lieu.exigence()));
        self.notes
    }
}
