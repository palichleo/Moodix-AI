//! Les fichiers qu'une réponse a changés, chacun une fois : écrit cinq fois, déplacé puis modifié, un fichier n'est qu'une
//! ligne. Et ce qu'on sait de chacun à la fin : ce que son dernier acte, ou une commande d'après, en a laissé.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use axolithe_outils::changements::{Acte, Avant, Contenu, Etat, Nature};

use super::reponse::Suivi;

/// Un fichier, ou un dossier déplacé, que la réponse a changé.
#[derive(Debug, Clone, PartialEq)]
pub struct Fichier {
    /// Où il était avant elle ; rien : elle l'a créé.
    pub origine: Option<PathBuf>,
    /// Où elle l'a laissé.
    pub actuel: PathBuf,
    /// Les mêmes, tels que le modèle les lit.
    pub dit_origine: String,
    pub dit_actuel: String,
    pub modifie: bool,
    pub dossier: bool,
    /// Le rang de ses actes dans la réponse.
    pub(super) actes: Vec<usize>,
    /// Ce qu'il contenait avant sa première écriture.
    avant: Option<Contenu>,
    /// Comment il est resté ; rien : personne ne le sait. `Some(None)` : une commande l'a effacé.
    connu: Option<Option<Etat>>,
    /// Un dossier où la réponse a changé quelque chose depuis : ce qu'on en sait n'est plus à jour.
    remue: bool,
}

/// Ce qui s'est passé dans une réponse, dans l'ordre.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Evenement {
    Acte(usize),
    /// Une commande a fini : sa place dans le journal, et ce qu'elle a laissé de ce qui était déjà changé.
    Commande(usize, Vec<(PathBuf, Option<Etat>)>),
}

/// Ce qu'on sait d'un endroit que la réponse a changé.
pub(super) struct Connu {
    pub chemin: PathBuf,
    pub etat: Option<Etat>,
    pub remue: bool,
}

impl Connu {
    /// Un endroit dont on ne sait rien encore.
    pub fn a_revoir(chemin: &Path) -> Connu {
        Connu {
            chemin: chemin.to_owned(),
            etat: None,
            remue: false,
        }
    }
}

impl Fichier {
    pub fn nom(&self) -> String {
        self.actuel
            .file_name()
            .map_or_else(|| self.actuel.to_string_lossy(), |nom| nom.to_string_lossy())
            .into_owned()
    }

    pub fn deplace(&self) -> bool {
        self.origine.as_ref().is_some_and(|origine| *origine != self.actuel)
    }

    pub(super) fn quoi(&self) -> &'static str {
        if self.origine.is_none() {
            "cree"
        } else if self.deplace() {
            "deplace"
        } else {
            "modifie"
        }
    }

    pub(super) fn connu(&self) -> Option<Connu> {
        Some(Connu {
            chemin: self.actuel.clone(),
            etat: self.connu.clone()?,
            remue: self.remue,
        })
    }

    /// La réponse finie, il est comme avant elle : parti puis revenu, créé puis effacé par une commande, ou ramené par elle à
    /// son contenu d'avant. Rien n'est à en dire.
    pub(super) fn est_comme_avant(&self) -> bool {
        match (&self.origine, &self.connu) {
            (None, Some(None)) => true,
            (Some(_), _) if self.deplace() => false,
            (Some(_), Some(Some(etat))) if self.modifie => {
                self.avant.is_some() && etat.empreinte == self.avant.as_ref().map(|avant| avant.empreinte.clone())
            }
            (Some(_), _) => !self.modifie,
            (None, _) => false,
        }
    }
}

/// Les fichiers des actes de `suite`. Ce qu'une commande a laissé est noté sur les actes d'avant elle qu'il concerne : les
/// derniers déplacements, et l'écriture d'où vient le contenu qu'elle a changé.
pub(super) fn relier(actes: &mut [Suivi], suite: &[Evenement]) -> Vec<Fichier> {
    let mut fichiers: Vec<Fichier> = Vec::new();
    // Où est chacun : mille déplacements ne se cherchent pas l'un l'autre.
    let mut ou: HashMap<PathBuf, usize> = HashMap::new();
    let mut dossiers: Vec<usize> = Vec::new();
    for evenement in suite {
        let rang = match evenement {
            Evenement::Acte(rang) => *rang,
            Evenement::Commande(place, laisses) => {
                for (chemin, etat) in laisses {
                    if let Some(fichier) = ou.get(chemin).and_then(|la| fichiers.get_mut(*la)) {
                        fichier.connu = Some(etat.clone());
                        fichier.remue = false;
                        noter(actes, fichier, *place, etat);
                    }
                }
                continue;
            }
        };
        let suivi = &actes[rang];
        let connu = suivi.avait_laisse.clone().map(Some);
        match &suivi.origine {
            Acte::Retire { .. } | Acte::Rien { .. } => {}
            Acte::Ecrit { chemin, dit, avant, .. } => {
                remuer(&mut fichiers, &dossiers, chemin);
                let garde = match avant {
                    Avant::Garde(avant) => Some(avant.clone()),
                    Avant::Absent | Avant::Perdu(_) => None,
                };
                if let Some(fichier) = ou.get(chemin).and_then(|la| fichiers.get_mut(*la)) {
                    fichier.actes.push(rang);
                    if fichier.origine.is_some() && !fichier.modifie {
                        fichier.modifie = true;
                        fichier.avant = garde;
                    }
                    fichier.connu = connu;
                    continue;
                }
                let neuf = *avant == Avant::Absent;
                ou.insert(chemin.clone(), fichiers.len());
                fichiers.push(Fichier {
                    origine: (!neuf).then(|| chemin.clone()),
                    actuel: chemin.clone(),
                    dit_origine: dit.clone(),
                    dit_actuel: dit.clone(),
                    modifie: !neuf,
                    dossier: false,
                    actes: vec![rang],
                    avant: garde,
                    connu,
                    remue: false,
                });
            }
            Acte::Deplace {
                de, vers, dit, etat, ..
            } => {
                remuer(&mut fichiers, &dossiers, de);
                let dossier = connu
                    .as_ref()
                    .and_then(Option::as_ref)
                    .or(etat.as_ref())
                    .is_some_and(|etat| etat.nature == Nature::Dossier);
                // Ce qu'un dossier contient le suit.
                if dossier {
                    for (la, fichier) in fichiers.iter_mut().enumerate() {
                        if let Ok(reste) = fichier.actuel.strip_prefix(de)
                            && !reste.as_os_str().is_empty()
                        {
                            ou.remove(&fichier.actuel);
                            fichier.actuel = vers.join(reste);
                            ou.insert(fichier.actuel.clone(), la);
                            fichier.dit_actuel = fichier.dit_actuel.replacen(&dit[0], &dit[1], 1);
                        }
                    }
                }
                let lui = ou.remove(de);
                ou.insert(vers.clone(), lui.unwrap_or(fichiers.len()));
                match lui.and_then(|lui| fichiers.get_mut(lui)) {
                    Some(fichier) => {
                        fichier.actes.push(rang);
                        fichier.actuel.clone_from(vers);
                        fichier.dit_actuel.clone_from(&dit[1]);
                        fichier.connu = connu;
                        fichier.remue = false;
                    }
                    None => {
                        if dossier {
                            dossiers.push(fichiers.len());
                        }
                        fichiers.push(Fichier {
                            origine: Some(de.clone()),
                            actuel: vers.clone(),
                            dit_origine: dit[0].clone(),
                            dit_actuel: dit[1].clone(),
                            modifie: false,
                            dossier,
                            actes: vec![rang],
                            avant: None,
                            connu,
                            remue: false,
                        });
                    }
                }
                remuer(&mut fichiers, &dossiers, vers);
            }
        }
    }
    fichiers
}

/// Quelque chose change à `chemin` : ce qu'on savait des dossiers déplacés où il se trouve n'est plus vrai.
fn remuer(fichiers: &mut [Fichier], dossiers: &[usize], chemin: &Path) {
    for la in dossiers {
        let dossier = &mut fichiers[*la];
        dossier.remue |= chemin != dossier.actuel && chemin.starts_with(&dossier.actuel);
    }
}

/// Note sur les actes de `fichier` ce que la commande finie à `place` en a laissé.
fn noter(actes: &mut [Suivi], fichier: &Fichier, place: usize, etat: &Option<Etat>) {
    let ecrit = |rang: &usize| matches!(actes[*rang].origine, Acte::Ecrit { .. });
    // Seulement déplacé, puis effacé : son contenu n'est gardé nulle part, il ne reviendra pas.
    if etat.is_none() && !fichier.actes.iter().any(ecrit) {
        return;
    }
    for rang in fichier.actes.iter().rev() {
        let suivi = &mut actes[*rang];
        // Remis puis rétabli depuis, il a laissé autre chose.
        if suivi.place < place {
            suivi.laisse = Some((place, etat.clone()));
        }
        if matches!(suivi.origine, Acte::Ecrit { .. }) {
            return;
        }
    }
}
