//! Défaire un changement gardé (`changements`). Un fichier n'est touché que s'il est encore tel que Moodix l'a laissé, d'après
//! son contenu, ou tel que l'a laissé ensuite une commande de la même réponse ; une place d'origine prise entre-temps reste à
//! celui qui la tient. Ce que défaire fait disparaître (le contenu d'aujourd'hui) est gardé d'abord, faute de quoi rien n'est
//! fait : défaire se défait à son tour, par la même pièce.
//!
//! Prévoir (`Disque::imagine`) suit le même code, pas à pas, sur un disque imaginé (`couche`) : rien ne bouge, et le compte est
//! celui de ce qui se ferait maintenant.

use std::cell::RefCell;
use std::fs;
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use moodix_core::Annulation;

use crate::changements::{Acte, Arrivee, Avant, CONTENU_MAX, Contenu, Etat, Issue, Nature, Perte, Temoin, absent};
use crate::couche::{Couche, Ici};
use crate::deplacer::{Autour, Saute, Voulu, juger, tout};
use crate::empreintes::seul_a_ecrire;
use crate::octets;
use crate::workspace::plus_proche_reel;

/// Pourquoi un changement n'a pas été défait. Rien n'a bougé alors.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Raison {
    /// Ce qu'il faudrait n'a jamais été gardé.
    Perdu(Perte),
    /// Il ne l'est plus : les plus anciens partent d'abord.
    TropAncien,
    /// Moodix a été coupé au milieu : personne ne sait dans quel état il l'a laissé.
    Interrompu,
    /// Autre chose l'a changé depuis.
    Change,
    /// Il n'est plus là.
    Absent,
    /// Ni son disque.
    DisqueAbsent,
    /// Autre chose est à sa place d'origine.
    PlacePrise,
    /// Le système l'a refusé : en lecture seule, tenu par un autre programme…
    Refuse(String),
}

impl Raison {
    /// Le mot que la page lit.
    pub fn mot(&self) -> &'static str {
        match self {
            Raison::Perdu(Perte::TropGros) => "trop-gros",
            Raison::Perdu(Perte::PasGarde) => "pas-garde",
            Raison::TropAncien => "trop-ancien",
            Raison::Interrompu => "interrompu",
            Raison::Change => "change",
            Raison::Absent => "absent",
            Raison::DisqueAbsent => "disque-absent",
            Raison::PlacePrise => "place-prise",
            Raison::Refuse(_) => "refuse",
        }
    }

    /// Ce que le système en a dit.
    pub fn detail(&self) -> Option<&str> {
        match self {
            Raison::Refuse(detail) => Some(detail),
            Raison::Perdu(_)
            | Raison::TropAncien
            | Raison::Interrompu
            | Raison::Change
            | Raison::Absent
            | Raison::DisqueAbsent
            | Raison::PlacePrise => None,
        }
    }

    fn du_systeme(erreur: &io::Error) -> Raison {
        Raison::Refuse(erreur.to_string())
    }

    /// Rien n'est à `chemin`.
    fn rien_a(chemin: &Path) -> Raison {
        match chemin.ancestors().last() {
            Some(racine) if absent(racine) => Raison::DisqueAbsent,
            Some(_) | None => Raison::Absent,
        }
    }
}

/// Un acte à défaire, et ce qu'on sait de ce qu'il a laissé.
#[derive(Debug, Clone, Copy)]
pub struct ADefaire<'a> {
    pub acte: &'a Acte,
    pub arrivee: Option<&'a Arrivee>,
    /// Ce que la dernière commande de la même réponse en a laissé ensuite ; `Some(None)` : plus rien.
    pub commande: Option<&'a Option<Etat>>,
    /// Un dossier retrouvé, en remontant, tel que cette commande l'avait laissé : ce qui y a changé depuis, c'est défaire qui
    /// l'a changé.
    pub retrouve: bool,
}

/// Le contenu d'un fichier, tel qu'il est maintenant ; ses octets, sauf sur un disque imaginé qui ne les a pas lus.
struct Trouve {
    contenu: Contenu,
    octets: Vec<u8>,
}

/// Ce qu'il y a à faire pour défaire une écriture ou un retrait.
enum Geste<'a> {
    /// Déjà comme il faut.
    Rien,
    Retirer(Trouve),
    Remplacer(Trouve, &'a Contenu),
    Creer(&'a Contenu),
}

/// Où défaire : sur le vrai disque, ou sur un disque imaginé qui en part, pour prévoir.
pub struct Disque<'a> {
    /// Vide, et qui le reste, sur le vrai.
    couche: Couche,
    imagine: bool,
    /// Un contenu gardé, d'après son empreinte.
    lire: &'a dyn Fn(&Contenu) -> io::Result<Vec<u8>>,
}

/// Des déplacements en train de se défaire sur le vrai disque.
struct EnArriere<'a> {
    actes: &'a [ADefaire<'a>],
    /// Pourquoi chacun n'a pas pu.
    raisons: RefCell<Vec<Option<Raison>>>,
}

impl Autour for EnArriere<'_> {
    /// Un dossier créé pour le déplacement qui vient de se défaire tiendrait la place de celui qui suit.
    fn preparer(&self, rang: usize) {
        if let Some(precedent) = rang.checked_sub(1).and_then(|rang| self.actes.get(rang)) {
            vider(
                &mut Couche::default(),
                false,
                precedent.acte.dossiers(precedent.arrivee),
            );
        }
    }

    fn verifier(&self, rang: usize) -> Result<(), Saute> {
        arrive(&Couche::default(), &self.actes[rang]).map_err(|raison| {
            self.raisons.borrow_mut()[rang] = Some(raison);
            Saute::Arrete
        })
    }
}

/// Ce qui est arrivé là est-il encore ce que Moodix, ou une commande d'après, y a laissé ?
fn arrive(couche: &Couche, a_defaire: &ADefaire<'_>) -> Result<(), Raison> {
    if a_defaire.retrouve {
        return Ok(());
    }
    let sien = a_defaire.acte.a_laisse(a_defaire.arrivee);
    let connus = [sien.as_ref(), a_defaire.commande.and_then(Option::as_ref)];
    // Un dossier trop grand pour être comparé, un fichier jamais vu.
    if connus.iter().flatten().next().is_none() {
        return Err(Raison::Perdu(Perte::PasGarde));
    }
    for connu in connus.into_iter().flatten() {
        match couche.est_encore(connu, a_defaire.acte.place()) {
            Ok(true) => return Ok(()),
            Ok(false) => {}
            Err(erreur) => return Err(Raison::du_systeme(&erreur)),
        }
    }
    Err(Raison::Change)
}

/// Retire ceux de ces dossiers, que Moodix avait créés, qui sont redevenus vides ; les plus profonds d'abord.
fn vider(couche: &mut Couche, imagine: bool, dossiers: &[PathBuf]) {
    let mut dossiers: Vec<&PathBuf> = dossiers.iter().collect();
    dossiers.sort_by_key(|dossier| std::cmp::Reverse(dossier.components().count()));
    for dossier in dossiers {
        // Un lien mis à sa place n'est pas ce dossier.
        if !couche.leger(dossier).is_ok_and(|etat| etat.nature == Nature::Dossier) {
            continue;
        }
        if !imagine {
            // (Le système refuse celui qui contient quelque chose.)
            let _ = fs::remove_dir(dossier);
        } else if couche.est_vide(dossier) {
            couche.retirer(dossier);
        }
    }
}

/// Un fichier neuf, ses dossiers avec lui ; la place prise entre-temps, rien n'est touché.
fn creer(chemin: &Path, octets: &[u8]) -> io::Result<()> {
    if let Some(parent) = chemin.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut fichier = fs::OpenOptions::new().write(true).create_new(true).open(chemin)?;
    let fait = fichier.write_all(octets);
    drop(fichier);
    if fait.is_err() {
        let _ = fs::remove_file(chemin);
    }
    fait
}

impl<'a> Disque<'a> {
    pub fn vrai(lire: &'a dyn Fn(&Contenu) -> io::Result<Vec<u8>>) -> Disque<'a> {
        Disque {
            couche: Couche::default(),
            imagine: false,
            lire,
        }
    }

    /// Le même, où rien ne se fait vraiment ; son témoin n'est jamais appelé.
    pub fn imagine(lire: &'a dyn Fn(&Contenu) -> io::Result<Vec<u8>>) -> Disque<'a> {
        Disque {
            imagine: true,
            ..Disque::vrai(lire)
        }
    }

    pub fn est_imagine(&self) -> bool {
        self.imagine
    }

    /// `chemin` est-il tel que `etat` le décrit ?
    pub fn est_encore(&self, etat: &Etat, chemin: &Path) -> bool {
        self.couche.est_encore(etat, chemin).unwrap_or_default()
    }

    /// Retire ceux de ces dossiers, que Moodix avait créés, qui sont redevenus vides.
    pub fn dossiers_vides(&mut self, dossiers: &[PathBuf]) {
        vider(&mut self.couche, self.imagine, dossiers);
    }

    /// Le fichier que l'écriture `a_defaire` a laissé à `chemin`, ou qu'une commande a laissé après elle ; rien quand c'est
    /// elle qui l'a effacé. `apres` : le contenu écrit.
    fn retrouver(&self, chemin: &Path, apres: &Contenu, a_defaire: &ADefaire<'_>) -> Result<Option<Trouve>, Raison> {
        let ici = match self.couche.leger(chemin) {
            Ok(ici) => ici,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
                return match a_defaire.commande {
                    Some(None) => Ok(None),
                    Some(Some(_)) | None => Err(Raison::rien_a(chemin)),
                };
            }
            Err(erreur) => return Err(Raison::du_systeme(&erreur)),
        };
        // Un lien mis à sa place, ou sur son chemin, mène ailleurs : rien ne s'y écrit.
        let bas = |chemin: &Path| chemin.to_string_lossy().to_lowercase();
        let ou = match self.couche.ici(chemin) {
            Ici::Vrai(ou) => Some(ou),
            Ici::Rien | Ici::Fichier(_) | Ici::Dossier => None,
        };
        let detourne = ou.as_ref().is_some_and(|ou| bas(&plus_proche_reel(ou)) != bas(ou));
        let sien = Etat::du_contenu(apres);
        let connus = [Some(&sien), a_defaire.commande.and_then(Option::as_ref)];
        let connus = || connus.into_iter().flatten().filter(|connu| connu.taille == ici.taille);
        if ici.nature != Nature::Fichier || detourne || connus().next().is_none() {
            return Err(Raison::Change);
        }
        if ici.taille > CONTENU_MAX {
            return Err(Raison::Perdu(Perte::TropGros));
        }
        let trouve = match ou {
            Some(ou) => {
                let octets = fs::read(ou).map_err(|erreur| Raison::du_systeme(&erreur))?;
                Trouve {
                    contenu: Contenu::de(&octets),
                    octets,
                }
            }
            None => Trouve {
                contenu: Contenu {
                    empreinte: ici.empreinte.clone().unwrap_or_default(),
                    taille: ici.taille,
                },
                octets: Vec::new(),
            },
        };
        let reconnu = connus().any(|connu| match &connu.empreinte {
            Some(empreinte) => *empreinte == trouve.contenu.empreinte,
            None => connu.date.is_some() && connu.date == ici.date,
        });
        if reconnu { Ok(Some(trouve)) } else { Err(Raison::Change) }
    }

    fn geste<'b>(&self, a_defaire: &ADefaire<'b>) -> Result<Geste<'b>, Raison> {
        match a_defaire.acte {
            Acte::Rien { .. } => Ok(Geste::Rien),
            Acte::Deplace { .. } => Err(Raison::Interrompu),
            Acte::Retire { chemin, contenu, .. } => {
                if !self.couche.absent(chemin) || self.couche.sous_un_fichier(chemin) {
                    return Err(Raison::PlacePrise);
                }
                Ok(Geste::Creer(contenu))
            }
            Acte::Ecrit {
                chemin, avant, apres, ..
            } => {
                if let Avant::Perdu(perte) = avant {
                    return Err(Raison::Perdu(*perte));
                }
                let trouve = self.retrouver(chemin, apres, a_defaire)?;
                match (avant, trouve) {
                    (Avant::Garde(avant), Some(trouve)) if trouve.contenu == *avant => Ok(Geste::Rien),
                    (Avant::Garde(avant), Some(trouve)) => Ok(Geste::Remplacer(trouve, avant)),
                    (Avant::Garde(_), None) if self.couche.sous_un_fichier(chemin) => Err(Raison::PlacePrise),
                    (Avant::Garde(avant), None) => Ok(Geste::Creer(avant)),
                    (Avant::Absent | Avant::Perdu(_), None) => Ok(Geste::Rien),
                    (Avant::Absent | Avant::Perdu(_), Some(trouve)) => {
                        // Protégé depuis : ce n'est pas à Moodix de l'enlever.
                        let vrai = match self.couche.ici(chemin) {
                            Ici::Vrai(ou) => fs::metadata(ou).ok(),
                            Ici::Rien | Ici::Fichier(_) | Ici::Dossier => None,
                        };
                        if vrai.is_some_and(|infos| infos.permissions().readonly()) {
                            return Err(Raison::Refuse("read-only".into()));
                        }
                        Ok(Geste::Retirer(trouve))
                    }
                }
            }
        }
    }

    /// Défait une écriture ou un retrait.
    pub fn ecriture(&mut self, a_defaire: &ADefaire<'_>, temoin: &dyn Temoin) -> Result<(), Raison> {
        // Un seul à écrire, de la vérification à la fin.
        let seul = (!self.imagine).then(seul_a_ecrire);
        let geste = self.geste(a_defaire)?;
        let garde = |contenu: &Contenu| (self.lire)(contenu).map_err(|_| Raison::TropAncien);
        let chemin = a_defaire.acte.place();
        let dit = a_defaire.acte.dit().to_owned();
        let ecrit = |avant: Avant, apres: &Contenu, dossiers| Acte::Ecrit {
            chemin: chemin.to_owned(),
            dit: dit.clone(),
            avant,
            apres: apres.clone(),
            dossiers,
        };
        let (inverse, neuf) = match &geste {
            Geste::Rien => (
                Acte::Rien {
                    chemin: chemin.to_owned(),
                    dit: dit.clone(),
                },
                None,
            ),
            Geste::Retirer(trouve) => (
                Acte::Retire {
                    chemin: chemin.to_owned(),
                    dit: dit.clone(),
                    contenu: trouve.contenu.clone(),
                },
                None,
            ),
            Geste::Remplacer(trouve, ancien) => (
                ecrit(Avant::Garde(trouve.contenu.clone()), ancien, Vec::new()),
                Some(garde(ancien)?),
            ),
            Geste::Creer(ancien) => (
                ecrit(Avant::Absent, ancien, self.couche.dossiers_manquants(chemin)),
                Some(garde(ancien)?),
            ),
        };
        let fait = if self.imagine {
            match &geste {
                Geste::Rien => Ok(()),
                Geste::Retirer(_) => self.couche.part(chemin).map(|()| self.couche.retirer(chemin)),
                Geste::Remplacer(_, ancien) => self.couche.s_ecrit(chemin).map(|()| self.couche.poser(chemin, ancien)),
                Geste::Creer(ancien) => {
                    self.couche.poser(chemin, ancien);
                    Ok(())
                }
            }
        } else {
            let perdu = match &geste {
                Geste::Retirer(trouve) | Geste::Remplacer(trouve, _) => Some(trouve.octets.as_slice()),
                Geste::Rien | Geste::Creer(_) => None,
            };
            let annonce = temoin.annoncer(vec![inverse.clone()], perdu);
            if !annonce.sure {
                annonce.finir(vec![Issue::PasFait]);
                return Err(Raison::Perdu(Perte::PasGarde));
            }
            let fait = match (&geste, &neuf) {
                (Geste::Retirer(_), _) => fs::remove_file(chemin),
                (Geste::Remplacer(..), Some(ancien)) => octets::poser(chemin, ancien),
                (Geste::Creer(_), Some(ancien)) => creer(chemin, ancien),
                (Geste::Rien | Geste::Remplacer(..) | Geste::Creer(_), _) => Ok(()),
            };
            annonce.finir(vec![match &fait {
                Ok(()) => Issue::Fait(None),
                Err(_) => inverse.constater(),
            }]);
            fait
        };
        drop(seul);
        if fait.is_ok() {
            self.dossiers_vides(a_defaire.acte.dossiers(None));
        }
        fait.map_err(|erreur| {
            if erreur.kind() == io::ErrorKind::AlreadyExists {
                Raison::PlacePrise
            } else {
                Raison::du_systeme(&erreur)
            }
        })
    }

    /// Défait des déplacements, dans l'ordre donné (le dernier fait d'abord), sous une seule trace. Celui dont une commande a
    /// effacé l'arrivée se donne seul : il n'a plus rien à ramener. Un autre genre d'acte n'a rien à faire ici.
    pub fn deplacements(&mut self, actes: &[ADefaire<'_>], temoin: &dyn Temoin) -> Vec<Result<(), Raison>> {
        if let [
            ADefaire {
                acte,
                commande: Some(None),
                ..
            },
        ] = actes
            && self.couche.absent(acte.place())
        {
            if !self.imagine {
                let rien = Acte::Rien {
                    chemin: acte.place().to_owned(),
                    dit: acte.dit().to_owned(),
                };
                temoin.annoncer(vec![rien], None).finir(vec![Issue::Fait(None)]);
            }
            return vec![Ok(())];
        }
        let mut voulus = Vec::new();
        for a_defaire in actes {
            let Acte::Deplace { de, vers, dit, .. } = a_defaire.acte else {
                return actes.iter().map(|_| Err(Raison::Interrompu)).collect();
            };
            voulus.push(Voulu {
                de: vers.clone(),
                vers: de.clone(),
                dit: [dit[1].clone(), dit[0].clone()],
            });
        }
        let en_arriere = EnArriere {
            actes,
            raisons: RefCell::new(vec![None; actes.len()]),
        };
        let (faits, mut raisons) = if self.imagine {
            let mut raisons = vec![None; actes.len()];
            let mut faits = Vec::new();
            for (rang, (a_defaire, voulu)) in actes.iter().zip(&voulus).enumerate() {
                faits.push(juger(&self.couche, voulu).and_then(|_| {
                    arrive(&self.couche, a_defaire).map_err(|raison| {
                        raisons[rang] = Some(raison);
                        Saute::Arrete
                    })?;
                    self.couche.part(&voulu.de)?;
                    self.couche.deplacer(&voulu.de, &voulu.vers);
                    Ok(())
                }));
                self.dossiers_vides(a_defaire.acte.dossiers(a_defaire.arrivee));
            }
            (faits, raisons)
        } else {
            let faits = tout(&voulus, Some(temoin), &Annulation::new(), &en_arriere);
            // Le dernier aussi.
            en_arriere.preparer(actes.len());
            (faits, en_arriere.raisons.into_inner())
        };
        faits
            .into_iter()
            .enumerate()
            .map(|(rang, fait)| {
                fait.map_err(|saute| match raisons[rang].take() {
                    Some(raison) => raison,
                    None => match saute {
                        Saute::Absent => Raison::rien_a(&voulus[rang].de),
                        Saute::Prise | Saute::DansLuiMeme | Saute::MemePlace | Saute::SousUnFichier => {
                            Raison::PlacePrise
                        }
                        Saute::AutreDisque => Raison::Refuse("another drive".into()),
                        Saute::Arrete => Raison::Interrompu,
                        Saute::Refuse(detail) | Saute::Systeme(detail) => Raison::Refuse(detail),
                    },
                })
            })
            .collect()
    }
}
