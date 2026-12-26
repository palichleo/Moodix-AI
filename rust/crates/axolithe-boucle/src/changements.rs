//! Ce que l'agent a changé sur le disque dans une conversation, réponse par réponse : gardé pendant qu'il travaille
//! (`TemoinDuTour`), dit à la page (`vue`), défait et rétabli quand l'utilisateur le demande (`appliquer`), ou prévu (`prevoir`).
//!
//! `axolithe_outils` sait ce qu'est un changement et comment le défaire, `axolithe_store::changements` le garde ; ici, à quelle
//! réponse il revient. Une remise est elle-même un changement gardé, qui nomme ceux qu'elle défait : « Rétablir » défait la
//! remise, et ainsi de suite. Rien n'est déduit d'un état gardé à part : le journal dit tout.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{Map, Value, json};

use axolithe_core::Probleme;
use axolithe_outils::changements::{
    Acte, Annonce, Arrivee, Avant, CONTENU_MAX, Contenu, Etat, Issue, Nature, Perte, Reste, Revu, Temoin, revoir,
};
use axolithe_outils::empreintes::seul_a_ecrire;
use axolithe_outils::remettre::{ADefaire, Disque, Raison};
use axolithe_store::changements::{Carnet, Fiche};
use axolithe_store::instants;

mod fichiers;
pub mod note;
mod reponse;

use fichiers::Connu;
pub use fichiers::Fichier;
pub use reponse::vue;
use reponse::{Reponse, Suivi};

/// Qui a fait un changement : la réponse (son tour), son appel, et le sous-agent qui l'a fait pour elle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Auteur {
    pub reponse: String,
    pub appel: String,
    pub sous_agent: Option<String>,
}

/// Dans quel sens va une remise.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sens {
    Remettre,
    Retablir,
}

impl Sens {
    pub fn mot(self) -> &'static str {
        match self {
            Sens::Remettre => "remettre",
            Sens::Retablir => "retablir",
        }
    }

    pub fn depuis(mot: &str) -> Option<Sens> {
        [Sens::Remettre, Sens::Retablir]
            .into_iter()
            .find(|sens| sens.mot() == mot)
    }
}

/// Ce qu'un regard autour d'une commande lit au plus : elle ne se fait jamais attendre. Au-delà, un fichier qu'elle a changé
/// passe pour changé depuis, et ne bouge pas.
const REGARD: Reste = Reste {
    octets: 64 * 1024 * 1024,
    choses: 20_000,
};

/// Un acte dans le journal : son annonce, et son rang dans elle.
type Cle = (String, usize);

/// Garde ce qu'un appel change dans le dossier de la conversation.
#[derive(Clone)]
pub struct TemoinDuTour {
    carnet: Carnet,
    auteur: Auteur,
    /// Une remise : son sens, et les actes que les siens défont, dans le même ordre.
    remise: Option<(Sens, Vec<Cle>)>,
    /// Des contenus qui doivent rester.
    proteges: Arc<HashSet<String>>,
}

impl TemoinDuTour {
    /// Celui d'un appel d'outil ; rien quand la conversation n'a pas de dossier à elle.
    pub fn de(historique: &Path, conversation: &str, auteur: Auteur) -> Option<Arc<dyn Temoin>> {
        let carnet = Carnet::de(historique, conversation)
            .inspect_err(|probleme| tracing::warn!("Changements non suivis : {probleme}"))
            .ok()?;
        Some(Arc::new(TemoinDuTour {
            carnet,
            auteur,
            remise: None,
            proteges: Arc::default(),
        }))
    }

    fn annonce(&self) -> Map<String, Value> {
        let mut annonce = Map::new();
        annonce.insert("quand".into(), json!(instants::maintenant()));
        annonce.insert("reponse".into(), json!(self.auteur.reponse));
        annonce.insert("appel".into(), json!(self.auteur.appel));
        if let Some(nom) = &self.auteur.sous_agent {
            annonce.insert("sousAgent".into(), json!(nom));
        }
        if let Some((sens, defait)) = &self.remise {
            annonce.insert("remise".into(), json!(sens.mot()));
            annonce.insert("defait".into(), json!(defait));
        }
        annonce
    }
}

impl TemoinDuTour {
    /// Une annonce sans acte. Perdue, elle est dite au journal d'Axolithe, et le travail continue.
    fn noter(&self, cle: &str, valeur: &Value) {
        let annonce = |_| {
            let mut annonce = self.annonce();
            annonce.insert(cle.into(), valeur.clone());
            annonce
        };
        let id = uuid::Uuid::new_v4().to_string();
        let _ = self.carnet.annoncer(&id, annonce, None, &self.proteges);
    }

    /// Ce que cette réponse a changé jusqu'ici, tel qu'elle l'a laissé.
    fn connus(&self) -> Vec<Connu> {
        match self.carnet.lire_ou(&self.auteur.reponse) {
            Ok(journal) => Reponse::toutes(&journal.fiches)
                .into_iter()
                .find(|reponse| reponse.id == self.auteur.reponse)
                .map(|reponse| reponse.connus())
                .unwrap_or_default(),
            Err(probleme) => {
                tracing::warn!("Changements d'avant une commande illisibles : {probleme}");
                Vec::new()
            }
        }
    }

    /// Avant une commande : ce qui n'est déjà plus comme la réponse l'a laissé est mis à part, ce n'est pas elle qui l'aura
    /// changé.
    fn regarder_avant(&self) -> Regard {
        let _seul = seul_a_ecrire();
        let connus = self.connus();
        let revus = regarder(&connus);
        let change = |revu: &Revu| matches!(revu, Revu::Autre(_) | Revu::Inconnu);
        let a_part = connus.iter().zip(revus);
        let a_part = a_part.filter(|(connu, revu)| !connu.remue && change(revu));
        Regard {
            a_part: a_part.map(|(connu, _)| connu.chemin.clone()).collect(),
            longueur: self.carnet.longueur(),
            connus,
        }
    }

    /// Une commande a fini : ce qu'elle a laissé de ce que la réponse avait changé. Son contenu n'est pas gardé : défaire le
    /// gardera s'il l'efface.
    fn regarder_apres(&self, avant: Regard) {
        let _seul = seul_a_ecrire();
        // Un sous-agent de la même réponse a pu écrire pendant ce temps.
        let mut connus = match self.carnet.longueur() == avant.longueur {
            true => avant.connus,
            false => self.connus(),
        };
        connus.retain(|connu| !avant.a_part.contains(&connu.chemin));
        self.noter_ce_qui_change(connus);
    }

    /// Note, de ce qu'on savait de ces endroits, ce qui n'est plus vrai.
    fn noter_ce_qui_change(&self, connus: Vec<Connu>) {
        let revus = regarder(&connus);
        let laisses: Vec<(PathBuf, Option<Etat>)> = connus
            .into_iter()
            .zip(revus)
            .filter_map(|(connu, revu)| match revu {
                Revu::Pareil | Revu::Inconnu => None,
                Revu::Redate(etat) => Some((connu.chemin, Some(etat))),
                Revu::Autre(etat) => Some((connu.chemin, etat)),
            })
            .collect();
        if !laisses.is_empty() {
            self.noter("laisse", &json!(laisses));
        }
    }
}

/// Ce qu'une réponse avait changé quand une commande est partie.
struct Regard {
    connus: Vec<Connu>,
    a_part: HashSet<PathBuf>,
    /// Où en était le journal.
    longueur: u64,
}

fn regarder(connus: &[Connu]) -> Vec<Revu> {
    let connus: Vec<(&Path, Option<&Etat>)> = connus
        .iter()
        .map(|connu| (connu.chemin.as_path(), connu.etat.as_ref()))
        .collect();
    revoir(&connus, &mut { REGARD })
}

impl Temoin for TemoinDuTour {
    fn annoncer(&self, mut actes: Vec<Acte>, contenu: Option<&[u8]>) -> Annonce {
        let id = uuid::Uuid::new_v4().to_string();
        let ecrite = |garde: bool| {
            if !garde && let Some(Acte::Ecrit { avant, .. }) = actes.first_mut() {
                *avant = Avant::Perdu(Perte::PasGarde);
            }
            let contenus: Vec<&String> = actes
                .iter()
                .flat_map(Acte::contenus)
                .map(|contenu| &contenu.empreinte)
                .collect();
            let mut annonce = self.annonce();
            annonce.insert("contenus".into(), json!(contenus));
            match serde_json::to_value(&actes) {
                Ok(actes) => annonce.insert("actes".into(), actes),
                // Un chemin qui ne s'écrit pas en texte.
                Err(erreur) => {
                    tracing::warn!("Changement qui ne se dit pas, non suivi : {erreur}");
                    None
                }
            };
            annonce
        };
        let (garde, ecrite) = self.carnet.annoncer(&id, ecrite, contenu, &self.proteges);
        let carnet = self.carnet.clone();
        Annonce::new(garde && ecrite.is_ok(), move |issues| {
            carnet.finir(&id, &json!(issues));
        })
    }

    fn commande(&self) -> Box<dyn FnOnce() + Send> {
        self.noter("commande", &json!(true));
        let (temoin, avant) = (self.clone(), self.regarder_avant());
        Box::new(move || temoin.regarder_apres(avant))
    }
}

fn actes_de(annonce: &Value) -> Vec<Acte> {
    annonce
        .get("actes")
        .and_then(|actes| serde_json::from_value(actes.clone()).ok())
        .unwrap_or_default()
}

fn issues_de(fiche: &Fiche) -> Option<Vec<Issue>> {
    serde_json::from_value(fiche.issue.clone()?).ok()
}

/// Ce qu'un arrêt a laissé sans issue, lu sur le disque et écrit. Seulement quand rien ne se fait dans la conversation. Un disque
/// débranché ne dit rien : la prochaine lecture regardera.
pub fn regler(carnet: &Carnet) -> Result<(), Probleme> {
    for fiche in carnet.lire()?.fiches {
        let actes = actes_de(&fiche.annonce);
        if issues_de(&fiche).is_none() && !actes.is_empty() && !actes.iter().any(Acte::disque_absent) {
            let issues: Vec<Issue> = actes.iter().map(Acte::constater).collect();
            carnet.finir(&fiche.id, &json!(issues));
        }
    }
    Ok(())
}

/// Ce qu'une remise a fait.
#[derive(Debug, Clone, PartialEq)]
pub struct Remise {
    /// Les fichiers revenus entièrement.
    pub revenus: Vec<Fichier>,
    /// Ceux qui ne le sont pas, ou pas entièrement : pourquoi, et la réponse suivante qui les a changés.
    pub laisses: Vec<(Fichier, Raison, Option<String>)>,
    /// Une commande a tourné pendant cette réponse.
    pub commande: bool,
}

impl Remise {
    /// Ce qu'elle a fait.
    pub fn json(&self) -> Value {
        json!({ "revenus": self.revenus.len(), "laisses": self.laisses_json() })
    }

    /// Ce qu'elle ferait, dans le sens `sens`.
    pub fn prevision(&self, sens: Sens) -> Value {
        let retires: Vec<String> = self
            .revenus
            .iter()
            .filter(|fichier| sens == Sens::Remettre && fichier.origine.is_none())
            .map(Fichier::nom)
            .collect();
        let deplaces = self
            .revenus
            .iter()
            .filter(|fichier| fichier.deplace() && !fichier.modifie);
        json!({
            "sens": sens.mot(),
            "reviennent": self.revenus.len() - retires.len(),
            "deplaces": deplaces.count(),
            "retires": retires,
            "laisses": self.laisses_json(),
            "commande": self.commande,
        })
    }

    fn laisses_json(&self) -> Vec<Value> {
        self.laisses
            .iter()
            .map(|(fichier, raison, suivante)| {
                json!({
                    "chemin": fichier.actuel,
                    "nom": fichier.nom(),
                    "raison": if suivante.is_some() { "reponse-suivante" } else { raison.mot() },
                    "detail": raison.detail(),
                    "reponse": suivante,
                })
            })
            .collect()
    }
}

/// Remet le disque comme avant `reponse`, ou la rétablit : ses changements défaits, le dernier d'abord. Ce qui a changé depuis
/// ne bouge pas, ni rien de ce qui en dépend. Rien : cette réponse n'a rien changé, ou n'est plus gardée.
pub fn appliquer(carnet: &Carnet, reponse: &str, sens: Sens) -> Result<Option<Remise>, Probleme> {
    let lire = |contenu: &Contenu| carnet.contenu(&contenu.empreinte);
    jouer(carnet, reponse, sens, Disque::vrai(&lire))
}

/// Ce que `appliquer` ferait maintenant, sans toucher à rien : la même remise, jouée sur un disque imaginé.
pub fn prevoir(carnet: &Carnet, reponse: &str, sens: Sens) -> Result<Option<Remise>, Probleme> {
    let lire = |contenu: &Contenu| carnet.contenu(&contenu.empreinte);
    jouer(carnet, reponse, sens, Disque::imagine(&lire))
}

/// Un pas d'une remise, en remontant.
enum Pas {
    Defaire(usize),
    /// Ici, une commande avait fini : le dossier que cet acte a déplacé est-il tel qu'elle l'avait laissé ?
    Regarder(usize),
}

fn jouer(carnet: &Carnet, reponse: &str, sens: Sens, mut disque: Disque<'_>) -> Result<Option<Remise>, Probleme> {
    regler(carnet)?;
    let journal = carnet.lire()?;
    let toutes = Reponse::toutes(&journal.fiches);
    let Some(siennes) = toutes.iter().find(|autre| autre.id == reponse) else {
        return Ok(None);
    };
    let concernes: HashSet<usize> = (0..siennes.actes.len())
        .filter(|rang| siennes.actes[*rang].remis == (sens == Sens::Retablir))
        .collect();
    let mut pas: Vec<(usize, Pas)> = Vec::new();
    for rang in &concernes {
        let suivi = &siennes.actes[*rang];
        pas.push((suivi.place, Pas::Defaire(*rang)));
        if let Some((place, Some(etat))) = &suivi.laisse
            && etat.nature == Nature::Dossier
        {
            pas.push((*place, Pas::Regarder(*rang)));
        }
    }
    pas.sort_by_key(|(place, _)| std::cmp::Reverse(*place));
    let proteges: HashSet<String> = concernes
        .iter()
        .flat_map(|rang| siennes.actes[*rang].acte.contenus())
        .map(|contenu| contenu.empreinte.clone())
        .collect();
    let mut temoin = TemoinDuTour {
        carnet: carnet.clone(),
        auteur: Auteur {
            reponse: reponse.to_string(),
            appel: String::new(),
            sous_agent: None,
        },
        remise: None,
        proteges: Arc::new(proteges),
    };
    let mut rates: HashMap<usize, Raison> = HashMap::new();
    let mut bloques: Vec<(PathBuf, Raison)> = Vec::new();
    let mut retrouves: HashSet<usize> = HashSet::new();
    let mut suite = pas.into_iter().map(|(_, pas)| pas).peekable();
    while let Some(pas) = suite.next() {
        let rang = match pas {
            Pas::Defaire(rang) => rang,
            Pas::Regarder(rang) => {
                let suivi = &siennes.actes[rang];
                if let Some((_, Some(etat))) = &suivi.laisse
                    && disque.est_encore(etat, suivi.acte.place())
                {
                    retrouves.insert(rang);
                }
                continue;
            }
        };
        let suivi = &siennes.actes[rang];
        if let Some(raison) = suivi.empeche(&bloques) {
            suivi.bloquer(&raison, &mut bloques);
            rates.insert(rang, raison);
            continue;
        }
        // Des déplacements qui se suivent se défont ensemble : une seule trace pour toute la liste.
        let ensemble_possible =
            |suivi: &Suivi| matches!(suivi.acte, Acte::Deplace { .. }) && !matches!(suivi.laisse, Some((_, None)));
        let mut ensemble = vec![rang];
        if ensemble_possible(suivi) {
            while let Some(Pas::Defaire(suivant)) = suite.next_if(|suivant| match suivant {
                Pas::Defaire(suivant) => {
                    let suivant = &siennes.actes[*suivant];
                    ensemble_possible(suivant) && suivant.empeche(&bloques).is_none()
                }
                Pas::Regarder(_) => false,
            }) {
                ensemble.push(suivant);
            }
        }
        let cles = ensemble
            .iter()
            .map(|rang| siennes.actes[*rang].courant.clone())
            .collect();
        temoin.remise = Some((sens, cles));
        let a_defaire: Vec<ADefaire<'_>> = ensemble
            .iter()
            .map(|rang| siennes.actes[*rang].a_defaire(retrouves.contains(rang)))
            .collect();
        let faits = match (&suivi.acte, a_defaire.as_slice()) {
            (Acte::Ecrit { .. } | Acte::Retire { .. } | Acte::Rien { .. }, [seul]) => {
                vec![disque.ecriture(seul, &temoin)]
            }
            (_, plusieurs) => disque.deplacements(plusieurs, &temoin),
        };
        for (rang, fait) in ensemble.into_iter().zip(faits) {
            if let Err(raison) = fait {
                siennes.actes[rang].bloquer(&raison, &mut bloques);
                rates.insert(rang, raison);
            }
        }
    }
    if rates.len() < concernes.len() {
        disque.dossiers_vides(&siennes.dossiers_a_retirer());
    }
    // Un dossier retrouvé, mais dont la place est prise : son contenu, lui, est revenu. Tel qu'il est laissé là, il se
    // reconnaîtra la fois suivante.
    if !disque.est_imagine() {
        let restes = retrouves.iter().filter(|rang| rates.contains_key(rang));
        let restes = restes.map(|rang| Connu::a_revoir(siennes.actes[*rang].acte.place()));
        temoin.remise = None;
        temoin.noter_ce_qui_change(restes.collect());
    }
    let mut remise = Remise {
        revenus: Vec::new(),
        laisses: Vec::new(),
        commande: siennes.commande,
    };
    for fichier in siennes.fichiers() {
        // La première raison rencontrée : les autres en découlent.
        let mut siens = fichier
            .actes
            .iter()
            .rev()
            .filter(|rang| concernes.contains(rang))
            .peekable();
        if siens.peek().is_none() {
            continue;
        }
        match siens.find_map(|rang| Some((*rang, rates.get(rang)?))) {
            None => remise.revenus.push(fichier.clone()),
            Some((rang, raison)) => {
                let suivante = matches!(raison, Raison::Change | Raison::Absent | Raison::PlacePrise)
                    .then(|| siennes.changee_ensuite(&siennes.actes[rang], &toutes))
                    .flatten();
                remise.laisses.push((fichier.clone(), raison.clone(), suivante));
            }
        }
    }
    Ok(Some(remise))
}

/// Pourquoi cet acte ne pourra pas revenir, d'après ce qui est gardé ; rien : il le pourra, si rien n'a changé depuis.
/// `commande` : ce qu'une commande en a laissé ensuite.
fn perte(
    acte: &Acte,
    arrivee: Option<&Arrivee>,
    commande: Option<&Option<Etat>>,
    gardes: &HashMap<String, u64>,
) -> Option<Raison> {
    let absent = |contenu: &Contenu| (!gardes.contains_key(&contenu.empreinte)).then_some(Raison::TropAncien);
    // Ce qui disparaîtrait se garde d'abord : trop lourd, il reste.
    let ici = match commande {
        Some(etat) => etat.as_ref().map_or(0, |etat| etat.taille),
        None => acte.a_laisse(arrivee).map_or(0, |etat| etat.taille),
    };
    let lourd = || (ici > CONTENU_MAX).then_some(Raison::Perdu(Perte::TropGros));
    match acte {
        Acte::Ecrit {
            avant: Avant::Perdu(perte),
            ..
        } => Some(Raison::Perdu(*perte)),
        Acte::Ecrit {
            avant: Avant::Garde(avant),
            ..
        } => absent(avant).or_else(lourd),
        Acte::Ecrit {
            avant: Avant::Absent, ..
        } => lourd(),
        Acte::Retire { contenu, .. } => absent(contenu),
        Acte::Rien { .. } => None,
        Acte::Deplace { .. } if commande.is_some() => None,
        Acte::Deplace { .. } => match arrivee.and_then(|arrivee| arrivee.etat.as_ref()) {
            Some(etat) if etat.nature != Nature::Dossier || etat.empreinte.is_some() => None,
            Some(_) | None => Some(Raison::Perdu(Perte::PasGarde)),
        },
    }
}

#[cfg(test)]
mod essais;
