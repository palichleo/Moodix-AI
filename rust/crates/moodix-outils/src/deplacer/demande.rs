//! La demande d'accord d'une liste de déplacements : les endroits qu'elle touche, et ce qui n'y bougera pas, vu d'avance en
//! jouant la liste, dans l'ordre, sur un disque imaginé (`couche`). Un serveur du réseau n'est pas joint avant l'accord : là,
//! rien n'est prévu.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use super::{Saute, Voulu, juger};
use crate::changements::{LISTE_MAX, Nature, lister};
use crate::couche::{Couche, cle};
use crate::lances::se_lance;
use crate::workspace::{Lieu, Workspace, plus_proche_reel};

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
    let voulus: Vec<&Voulu> = lus.iter().flatten().collect();
    let mut demande = Deplacements {
        endroits: endroits(workspace, &voulus),
        total: lus.len(),
        dossier: commun(&voulus),
        ..Deplacements::default()
    };
    if demande.endroits.iter().any(|(_, lieu)| *lieu == Lieu::Reseau) {
        return (demande, None);
    }
    let mut couche = Couche::default();
    let prevus: Vec<Result<(), Saute>> = lus
        .iter()
        .map(|lu| {
            let voulu = lu.as_ref().map_err(Saute::clone)?;
            if couche.leger(&voulu.de).is_ok_and(|etat| etat.nature == Nature::Dossier) {
                demande.dossiers += 1;
            }
            juger(&couche, voulu)?;
            couche.part(&voulu.de)?;
            couche.deplacer(&voulu.de, &voulu.vers);
            Ok(())
        })
        .collect();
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

/// Les endroits que la liste touche, chacun une fois, du plus exigeant au moins exigeant : le dossier de chaque départ et de
/// chaque arrivée, et ce qui s'y lancerait tout seul.
fn endroits(workspace: &Workspace, voulus: &[&Voulu]) -> Vec<(PathBuf, Lieu)> {
    let mut reels: HashMap<PathBuf, (PathBuf, Lieu)> = HashMap::new();
    let mut vus = HashSet::new();
    let mut endroits = Vec::new();
    let mut noter = |chemin: PathBuf, lieu: Lieu| {
        if vus.insert(chemin.clone()) {
            endroits.push((chemin, lieu));
        }
    };
    let racine = workspace.racine();
    for voulu in voulus {
        for chemin in [&voulu.de, &voulu.vers] {
            // C'est le nom qui change de place, pas ce qu'il désigne : le dossier où il est compte, jamais son lien suivi.
            let parent = chemin.parent().unwrap_or(chemin);
            let (reel, lieu) = reels.entry(parent.to_owned()).or_insert_with(|| {
                let lieu = workspace.lieu(parent);
                let reel = if lieu == Lieu::Reseau {
                    parent.to_owned()
                } else {
                    plus_proche_reel(parent)
                };
                (reel, lieu)
            });
            let entier = chemin.file_name().map_or_else(|| reel.clone(), |nom| reel.join(nom));
            if se_lance(chemin, racine) || se_lance(&entier, racine) {
                noter(entier, Lieu::SeLance);
            } else {
                noter(reel.clone(), *lieu);
            }
        }
        // Un dossier emporte ce qu'il contient : `x/settings.json` ne se lance pas, `.claude/settings.json` si.
        if workspace.lieu(voulu.de.parent().unwrap_or(&voulu.de)) != Lieu::Reseau
            && Couche::default()
                .leger(&voulu.de)
                .is_ok_and(|etat| etat.nature == Nature::Dossier)
        {
            match lister(&voulu.de, LISTE_MAX) {
                Ok(Some(liste)) => {
                    for (relatif, _) in liste {
                        let (avant, apres) = (voulu.de.join(&relatif), voulu.vers.join(&relatif));
                        if se_lance(&apres, racine) && !se_lance(&avant, racine) {
                            noter(apres, Lieu::SeLance);
                        }
                    }
                }
                // Trop grand, ou fermé : dans le doute, il se demande.
                Ok(None) | Err(_) => noter(voulu.vers.clone(), Lieu::SeLance),
            }
        }
    }
    endroits.sort_by_key(|(_, lieu)| std::cmp::Reverse(lieu.exigence()));
    endroits
}
