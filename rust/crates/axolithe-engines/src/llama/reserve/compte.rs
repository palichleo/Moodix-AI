//! Le compte de la réserve commune : ce que chaque place y tient, et ce qu'il faut faire avant qu'une demande parte. Rien ici ne
//! parle au moteur.
//!
//! - Une demande part quand ce qu'elle lira et écrira tient à côté de ce que tiennent les autres.
//! - Sinon, la conversation au repos depuis le plus longtemps est rangée en mémoire vive, celle de l'utilisateur après toutes
//!   les autres. Personne au repos : la demande attend la fin d'une réponse.
//! - Ce qui se fait en fond ne range que ce qui dort (`SOMMEIL`). Une petite question (un titre, un souvenir) range qui se repose :
//!   elle rend la place en une seconde. Elle n'efface personne ; mais quand la mémoire vive est pleine et que plus rien n'avance,
//!   elle prend la place d'une conversation que l'utilisateur a laissée pour une autre : sans cela, elle attendrait une heure.
//! - Deux conversations s'échangent toujours, celle qui revient contre celle qui se repose : la mémoire vive n'en tient pas plus.
//! - La mémoire vive manque aussi : les agents travaillent moins à la fois, ceux qui ont commencé d'abord. Une conversation
//!   n'est effacée que si personne ne la reprend (un sous-agent qui a fini, `OUBLI`), si l'utilisateur attendrait sans cela, ou
//!   si plus rien n'avance.

use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant};

use axolithe_core::file::Rang;

/// Moins de jetons que cela se relisent plus vite qu'ils ne se rangent.
const PEU: u64 = 512;
/// La part de la réserve que les agents laissent à ce que l'utilisateur dira : son message part sans rien ranger.
const AVANCE: u64 = 16;
/// Ce que le moteur prend de plus que ce qui est compté : les mots devinés, une bouchée à cheval.
const JEU: u64 = 1_024;
/// Une question de fond qui tient dans si peu est petite.
const PETITE: u64 = 8_192;
/// Au repos depuis plus longtemps, une conversation peut être rangée pour ce qui se fait en fond.
const SOMMEIL: Duration = Duration::from_secs(120);
/// Et depuis plus longtemps encore, elle peut être effacée : son agent attend peut-être un long outil, ou son tour.
const OUBLI: Duration = Duration::from_secs(3_600);

/// Ce qu'une place tient, d'après le moteur.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Vue {
    pub jetons: u64,
    pub travaille: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Avis {
    Partir,
    /// Garder en mémoire vive ce que tient cette place, puis la vider.
    Ranger(u16),
    /// Vider cette place : la mémoire vive n'a plus où garder ce qu'elle tient.
    Effacer(u16),
    /// Quelqu'un doit finir d'abord.
    Attendre,
    /// La mémoire vive n'a plus où ranger personne : ceux qui ont commencé passent devant.
    Manquer,
}

/// Ce qui se passe autour d'une demande au moment de la juger.
#[derive(Debug, Clone, Copy)]
pub struct Autour<'a> {
    /// Ce que tient chaque place.
    pub vues: &'a [Vue],
    /// Les places dont le moteur n'a pas voulu se défaire.
    pub sauf: &'a BTreeSet<u16>,
    /// Ceux qui attendent de repartir : leur conversation n'est pas délaissée.
    pub attendus: &'a BTreeSet<u64>,
    /// Rien n'avance depuis un moment.
    pub bloques: bool,
    pub maintenant: Instant,
}

/// Une demande qui voudrait partir.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Voulue {
    pub place: u16,
    pub qui: Option<u64>,
    pub rang: Rang,
    /// Ce qu'elle tiendra : ce qu'elle lit, et la réponse.
    pub jetons: u64,
}

#[derive(Debug, Clone, Copy)]
struct Occupant {
    qui: Option<u64>,
    rang: Rang,
    /// Ce qu'il tiendra à la fin de sa réponse ; rien : il ne répond pas.
    promis: Option<u64>,
    depuis: Instant,
}

/// Une conversation rangée en mémoire vive.
#[derive(Debug, Clone, Copy)]
struct Rangee {
    rang: Rang,
    jetons: u64,
    depuis: Instant,
}

impl Autour<'_> {
    fn delaissee(&self, qui: Option<u64>, rang: Rang, depuis: Instant) -> bool {
        let oubli = match rang {
            Rang::Utilisateur | Rang::Agent => OUBLI,
            // Une lecture en fond ne dit pas sa fin.
            Rang::Fond => SOMMEIL,
        };
        let attendue = qui.is_some_and(|qui| self.attendus.contains(&qui));
        self.maintenant.duration_since(depuis) >= oubli && !attendue
    }
}

#[derive(Debug, Default)]
pub struct Compte {
    total: u64,
    occupants: BTreeMap<u16, Occupant>,
    rangees: BTreeMap<u64, Rangee>,
    /// Les sous-agents qui ont rendu leur travail : personne ne reprendra leur conversation.
    finis: BTreeSet<u64>,
}

impl Compte {
    pub fn new(total: u32) -> Self {
        Compte {
            total: u64::from(total),
            ..Compte::default()
        }
    }

    /// Ce qu'il faut faire pour que cette demande parte. `rangeable` : la mémoire vive peut-elle garder une conversation de
    /// tant de jetons ?
    pub fn juger(&self, voulue: &Voulue, autour: Autour<'_>, rangeable: impl Fn(u64) -> bool) -> Avis {
        let Autour { vues, sauf, .. } = autour;
        let utilisateur = voulue.rang == Rang::Utilisateur;
        let places = || (0..).zip(vues.iter().copied());
        let libre_de = |place: u16| self.occupants.get(&place).is_none_or(|un| un.promis.is_none());
        let delaissee = |place: u16| {
            let occupant = self.occupants.get(&place);
            occupant.is_some_and(|un| autour.delaissee(un.qui, un.rang, un.depuis))
        };
        let dort = |place: u16| {
            let occupant = self.occupants.get(&place);
            occupant.is_none_or(|un| autour.maintenant.duration_since(un.depuis) >= SOMMEIL)
        };
        let petite = voulue.rang == Rang::Fond && voulue.jetons <= PETITE;
        let presse = utilisateur || (autour.bloques && !petite);
        let derniere = self.derniere_de_l_utilisateur();
        let laissee =
            |place: u16| self.est_a_l_utilisateur(place) && derniere.is_some_and(|la| la != place) && dort(place);
        let liberer = |place: u16, jetons: u64| {
            // Une question posée en passant (un titre), un sous-agent qui a fini : personne n'y reviendra.
            if self.est_finie(place) {
                Some(Avis::Effacer(place))
            } else if voulue.rang == Rang::Fond && !petite && !dort(place) {
                None
            } else if rangeable(jetons) {
                Some(Avis::Ranger(place))
            } else {
                let cede = presse || delaissee(place) || (petite && autour.bloques && laissee(place));
                cede.then_some(Avis::Effacer(place))
            }
        };
        // Quelqu'un d'autre est à sa place.
        let ici = vues.get(usize::from(voulue.place)).copied().unwrap_or_default();
        if ici.jetons > PEU && !sauf.contains(&voulue.place) && self.prise(voulue) {
            match liberer(voulue.place, ici.jetons) {
                // Déjà rangée, la conversation qui revient prend la sienne, et le moteur range l'autre du même coup.
                Some(Avis::Ranger(_)) if self.est_rangee(voulue.qui) => {}
                avis => return avis.unwrap_or(Avis::Manquer),
            }
        }
        let tenus: u64 = places()
            .filter(|(place, _)| *place != voulue.place)
            .map(|(place, vue)| self.tiendra(place, vue, utilisateur))
            .sum();
        if tenus + voulue.jetons + JEU <= self.total {
            return Avis::Partir;
        }
        let mut au_repos: Vec<(u16, Vue)> = places()
            .filter(|(place, vue)| *place != voulue.place && !sauf.contains(place) && vue.jetons > PEU)
            .filter(|(place, vue)| !vue.travaille && libre_de(*place))
            .collect();
        au_repos.sort_by_key(|(place, _)| (!self.est_finie(*place), self.occupants.get(place).map(|un| un.depuis)));
        let (siennes, autres): (Vec<_>, Vec<_>) = au_repos
            .into_iter()
            .partition(|(place, _)| self.est_a_l_utilisateur(*place));
        if let Some(avis) = autres.iter().find_map(|(place, vue)| liberer(*place, vue.jetons)) {
            return avis;
        }
        // Quelqu'un se repose, et rien ne peut le garder.
        if !autres.is_empty() {
            return Avis::Manquer;
        }
        if places().any(|(place, vue)| place != voulue.place && (vue.travaille || !libre_de(place))) {
            return Avis::Attendre;
        }
        let sienne = siennes.iter().find_map(|(place, vue)| liberer(*place, vue.jetons));
        // Seule au monde, elle a toujours la réserve entière.
        sienne.unwrap_or(if siennes.is_empty() {
            Avis::Partir
        } else {
            Avis::Manquer
        })
    }

    /// Ce que cette place tiendra tant que son occupant y est.
    fn tiendra(&self, place: u16, vue: Vue, utilisateur: bool) -> u64 {
        match self.occupants.get(&place) {
            Some(Occupant {
                promis: Some(promis), ..
            }) => vue.jetons.max(*promis),
            // Ce que l'utilisateur dira ensuite a déjà sa place.
            Some(Occupant {
                rang: Rang::Utilisateur,
                ..
            }) if !utilisateur && !vue.travaille && vue.jetons > PEU => vue.jetons + self.total / AVANCE,
            Some(_) | None => vue.jetons,
        }
    }

    /// Sa place tient la conversation d'un autre. Ce qu'Axolithe y a remis en ouvrant le modèle est pour elle.
    fn prise(&self, voulue: &Voulue) -> bool {
        let autre = |un: &Occupant| un.qui.is_none() || un.qui != voulue.qui;
        self.occupants.get(&voulue.place).is_some_and(autre)
    }

    fn est_finie(&self, place: u16) -> bool {
        let fini = |qui| self.finis.contains(&qui);
        self.occupants.get(&place).is_some_and(|un| un.qui.is_none_or(fini))
    }

    /// Une place qui tient encore ce que personne ne reprendra, et ce qu'elle tient.
    pub fn a_vider(&self, vues: &[Vue]) -> Option<(u16, u64)> {
        let finie = |(place, vue): &(u16, &Vue)| vue.jetons > PEU && !vue.travaille && self.est_finie(*place);
        (0..).zip(vues).find(finie).map(|(place, vue)| (place, vue.jetons))
    }

    /// Ce sous-agent a rendu son travail.
    pub fn congedier(&mut self, qui: u64) {
        if self.commencee(Some(qui)) {
            self.finis.insert(qui);
        }
    }

    pub fn est_rangee(&self, qui: Option<u64>) -> bool {
        qui.is_some_and(|qui| self.rangees.contains_key(&qui))
    }

    /// Ce qu'Axolithe a remis à une place en ouvrant le modèle est à lui aussi.
    fn est_a_l_utilisateur(&self, place: u16) -> bool {
        self.occupants.get(&place).is_none_or(|un| un.rang == Rang::Utilisateur)
    }

    /// Où l'utilisateur a parlé en dernier.
    fn derniere_de_l_utilisateur(&self) -> Option<u16> {
        let siennes = self.occupants.iter().filter(|(_, un)| un.rang == Rang::Utilisateur);
        siennes.max_by_key(|(_, un)| un.depuis).map(|(place, _)| *place)
    }

    /// Sa conversation est-elle encore là, à une place ou en mémoire vive ?
    pub fn commencee(&self, qui: Option<u64>) -> bool {
        qui.is_some() && (self.est_rangee(qui) || self.occupants.values().any(|un| un.qui == qui))
    }

    /// Toutes celles que quelqu'un reprendra ont une demande qui attend : aucune ne fera de place d'elle-même.
    pub fn toutes_attendent(&self, attendus: &BTreeSet<u64>) -> bool {
        let a_une_place = self.occupants.values().filter_map(|un| un.qui);
        let toutes = a_une_place.chain(self.rangees.keys().copied());
        let mut toutes = toutes.filter(|qui| !self.finis.contains(qui)).peekable();
        toutes.peek().is_some() && toutes.all(|qui| attendus.contains(&qui))
    }

    /// Les jetons de chaque conversation à une place, puis en mémoire vive, sauf celles qui sont finies.
    pub fn vivantes(&self, vues: &[Vue]) -> (Vec<u64>, Vec<u64>) {
        let a_une_place = (0..)
            .zip(vues)
            .filter(|(place, vue)| vue.jetons > PEU && !self.est_finie(*place));
        let rangees = self.rangees.iter().filter(|(qui, _)| !self.finis.contains(qui));
        (
            a_une_place.map(|(_, vue)| vue.jetons).collect(),
            rangees.map(|(_, une)| une.jetons).collect(),
        )
    }

    /// Les conversations rangées que personne ne reprendra, en jetons : les premières que le moteur jette quand il manque de
    /// place, tant qu'aucune plus ancienne ne sert encore.
    pub fn delaissees(&self, autour: Autour<'_>) -> Vec<u64> {
        let mut toutes: Vec<_> = self.rangees.iter().collect();
        toutes.sort_by_key(|(_, une)| une.depuis);
        let mortes = toutes
            .into_iter()
            .take_while(|(qui, une)| self.finis.contains(qui) || autour.delaissee(Some(**qui), une.rang, une.depuis));
        mortes.map(|(_, une)| une.jetons).collect()
    }

    /// Cette demande part ; `tenait` : ce que sa place tenait. Vrai : sa conversation revient de la mémoire vive.
    pub fn partir(&mut self, voulue: &Voulue, tenait: u64, maintenant: Instant) -> bool {
        // Le moteur range lui-même celle dont elle prend la place.
        if self.prise(voulue) {
            self.ranger(voulue.place, tenait, maintenant);
        }
        let revient = voulue.qui.is_some_and(|qui| self.rangees.remove(&qui).is_some());
        if let Some(qui) = voulue.qui {
            self.finis.remove(&qui);
        }
        self.occupants.insert(
            voulue.place,
            Occupant {
                qui: voulue.qui,
                rang: voulue.rang,
                promis: Some(voulue.jetons),
                depuis: maintenant,
            },
        );
        revient
    }

    /// Ce que tenait cette place est maintenant en mémoire vive.
    pub fn ranger(&mut self, place: u16, jetons: u64, maintenant: Instant) {
        if let Some(Occupant {
            qui: Some(qui), rang, ..
        }) = self.occupants.remove(&place)
            && jetons > PEU
        {
            self.rangees.insert(
                qui,
                Rangee {
                    rang,
                    jetons,
                    depuis: maintenant,
                },
            );
        }
    }

    pub fn effacer(&mut self, place: u16) {
        self.occupants.remove(&place);
    }

    /// Une réponse plus longue que prévu : ce qu'elle tiendra. Vrai : le compte a changé.
    pub fn grandir(&mut self, place: u16, tient: u64, de_plus: u64) -> bool {
        let Some(promis) = self.occupants.get_mut(&place).and_then(|un| un.promis.as_mut()) else {
            return false;
        };
        let serre = tient + de_plus / 4 > *promis;
        if serre {
            *promis = tient + de_plus;
        }
        serre
    }

    /// Celui qui répondait à cette place a fini : sa conversation y reste, au repos.
    pub fn finir(&mut self, place: u16, maintenant: Instant) {
        if let Some(un) = self.occupants.get_mut(&place) {
            un.promis = None;
            un.depuis = maintenant;
        }
    }
}

#[cfg(test)]
mod essais;
