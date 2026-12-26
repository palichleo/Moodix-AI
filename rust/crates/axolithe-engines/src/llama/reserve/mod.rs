//! La réserve commune, comptée avant chaque départ (`compte.rs`). Pleine, llama.cpp vide la première place au repos, ou met la
//! demande la plus récente en pause : dans les deux cas, il jette ce qu'il avait lu et le relit plus tard. Le 25/12, une
//! conversation et trois sous-agents ont ainsi relu 840 000 jetons pour 390 000 utiles. Sa pause n'est plus qu'un filet.
//!
//! Ranger une conversation : une demande d'un jeton à sa place. Le moteur garde d'abord en mémoire vive ce qui y était
//! (`--cache-ram`), et le reprend dès que cette conversation revient, à n'importe quelle place. Mesuré le 25/12 avec Glimmer
//! INT4 et son DFLASH (b13712) : 80 000 jetons rangés en 0,3 s, premier mot en 0,6 s au retour au lieu de 0,4, le même texte à
//! température 0 ; les relire prend 70 s.

mod accueil;
mod compte;
mod vive;

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axolithe_core::Annulation;
use axolithe_core::file::Rang;
use tokio::sync::Notify;

use compte::{Autour, Avis, Compte};
pub(super) use compte::{Voulue, Vue};
use vive::marge;
pub use vive::{Poids, Vive};

use super::carte::LireMemoire;
use super::options::LirePrise;
use super::porte::Porte;
use super::reprise::verrou;

/// La réponse comptée d'avance, au plus ; plus longue, elle est recomptée en route.
pub const REPONSE: u64 = 4_096;
/// Une réponse en cours est recomptée toutes ces secondes : elle écrit bien moins que le quart de `REPONSE` entre deux.
const RECOMPTE: Duration = Duration::from_secs(3);
/// Une demande qui attend regarde aussi d'elle-même : une place peut se vider sans qu'Axolithe le sache.
const REGARD: Duration = Duration::from_secs(1);

/// Une demande attend sans que rien n'avance depuis tout ce temps : plutôt relire une conversation que rester là.
const PATIENCE: Duration = Duration::from_secs(10);

/// Une demande qui attend de partir.
#[derive(Debug, Clone, Copy)]
struct Attente {
    rang: (Rang, u64),
    qui: Option<u64>,
    recul: Recul,
}

/// La mémoire vive manque : ceux qui ont une conversation en cours passent avant ceux qui commencent, et qui peut partir passe
/// avant tous ceux-là.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Recul {
    Aucun,
    Commencee,
    Neuve,
}

/// Le programme du moteur, et ce qu'il prenait de mémoire vive avant la première conversation, en octets.
#[derive(Debug, Clone, Copy)]
struct Programme {
    pid: u32,
    a_vide: Option<u64>,
}

#[derive(Default)]
struct Etat {
    /// Rien : une seule place, ou pas de modèle ouvert.
    compte: Option<Compte>,
    /// Le combien de ses comptes : une réponse d'avant une réouverture n'y touche plus.
    ouverture: u64,
    poids: Poids,
    vive: Vive,
    /// La dernière fois qu'une réponse a commencé ou fini.
    avance: Option<Instant>,
    programme: Option<Programme>,
    attendent: Vec<Attente>,
}

impl Etat {
    fn celui(&mut self, ouverture: u64) -> Option<&mut Compte> {
        self.compte.as_mut().filter(|_| self.ouverture == ouverture)
    }

    /// Ce que le moteur garde en mémoire vive : conversations rangées, et points de reprise de toutes.
    fn garde(&mut self, lire: &LirePrise) -> f64 {
        let Some(programme) = &mut self.programme else {
            return 0.0;
        };
        let Some(prise) = lire(programme.pid) else { return 0.0 };
        prise.saturating_sub(*programme.a_vide.get_or_insert(prise)) as f64
    }

    /// Une demande attend depuis `depuis`, et rien n'avance : tous s'attendent, ou plus personne ne revient d'un outil.
    fn bloques(&self, vues: &[Vue], depuis: Instant) -> bool {
        if vues.iter().any(|vue| vue.travaille) {
            return false;
        }
        let attendus = self.attendent.iter().filter_map(|une| une.qui).collect();
        let tous = self
            .compte
            .as_ref()
            .is_some_and(|compte| compte.toutes_attendent(&attendus));
        let depuis = self.avance.map_or(depuis, |avance| avance.max(depuis));
        tous || depuis.elapsed() >= PATIENCE
    }
}

pub(super) struct Reserve {
    etat: Mutex<Etat>,
    /// Un départ à la fois regarde les places et range.
    etroite: tokio::sync::Mutex<()>,
    bouge: Notify,
    numeros: AtomicU64,
    lire_memoire: LireMemoire,
    lire_prise: LirePrise,
}

/// Une demande partie : sa part de la réserve est tenue jusqu'à ce que ceci soit lâché.
pub struct Depart {
    reserve: Arc<Reserve>,
    ouverture: u64,
    place: u16,
    /// Sa conversation revient de la mémoire vive : rien d'autre ne doit être mis à sa place.
    pub(super) revient: bool,
    fini: Annulation,
}

impl Drop for Depart {
    fn drop(&mut self) {
        self.fini.annuler();
        let mut etat = verrou(&self.reserve.etat);
        if let Some(compte) = etat.celui(self.ouverture) {
            compte.finir(self.place, Instant::now());
            etat.avance = Some(Instant::now());
        }
        drop(etat);
        self.reserve.bouge.notify_waiters();
    }
}

/// Une demande qui attend : partie ou lâchée, elle ne retient plus les autres.
struct Tour<'a> {
    reserve: &'a Reserve,
    rang: (Rang, u64),
    depuis: Instant,
}

impl Tour<'_> {
    /// À elle de partir ?
    fn vient(&self) -> bool {
        let etat = verrou(&self.reserve.etat);
        let premiere = etat.attendent.iter().min_by_key(|une| (une.recul, une.rang));
        premiere.is_some_and(|une| une.rang == self.rang)
    }

    fn reculer(&self) {
        let mut etat = verrou(&self.reserve.etat);
        let Etat { compte, attendent, .. } = &mut *etat;
        let Some(elle) = attendent.iter_mut().find(|une| une.rang == self.rang) else {
            return;
        };
        let commencee = compte.as_ref().is_some_and(|compte| compte.commencee(elle.qui));
        let recul = if commencee { Recul::Commencee } else { Recul::Neuve };
        if std::mem::replace(&mut elle.recul, recul) != recul {
            drop(etat);
            self.reserve.bouge.notify_waiters();
        }
    }
}

impl Drop for Tour<'_> {
    fn drop(&mut self) {
        verrou(&self.reserve.etat).attendent.retain(|une| une.rang != self.rang);
        self.reserve.bouge.notify_waiters();
    }
}

impl Reserve {
    pub(super) fn new(lire_memoire: LireMemoire, lire_prise: LirePrise) -> Arc<Self> {
        Arc::new(Reserve {
            etat: Mutex::default(),
            etroite: tokio::sync::Mutex::new(()),
            bouge: Notify::new(),
            numeros: AtomicU64::new(0),
            lire_memoire,
            lire_prise,
        })
    }

    /// Un modèle s'ouvre, ses places vides. `total` : les jetons qu'elles se partagent ; rien : il n'en a qu'une.
    pub(super) fn ouvrir(&self, total: Option<u32>, poids: Poids, vive: Vive) {
        let mut etat = verrou(&self.etat);
        etat.compte = total.map(Compte::new);
        etat.ouverture += 1;
        etat.poids = poids;
        etat.vive = vive;
        etat.programme = None;
    }

    /// Le programme qui tient ce modèle est lancé.
    pub(super) fn suivre(&self, pid: u32) {
        verrou(&self.etat).programme = Some(Programme { pid, a_vide: None });
    }

    pub(super) fn compte(&self) -> bool {
        verrou(&self.etat).compte.is_some()
    }

    /// Ce sous-agent a rendu son travail : ce qu'il tenait se libère au premier besoin, sans être gardé.
    pub(super) fn congedier(&self, qui: u64) {
        if let Some(compte) = &mut verrou(&self.etat).compte {
            compte.congedier(qui);
        }
        self.bouge.notify_waiters();
    }

    fn inscrire(&self, voulue: &Voulue) -> Tour<'_> {
        let rang = (voulue.rang, self.numeros.fetch_add(1, Ordering::Relaxed));
        verrou(&self.etat).attendent.push(Attente {
            rang,
            qui: voulue.qui,
            recul: Recul::Aucun,
        });
        Tour {
            reserve: self,
            rang,
            depuis: Instant::now(),
        }
    }

    /// Ce que ce départ demande maintenant ; rien : le modèle s'est fermé.
    fn juger(&self, vues: &[Vue], voulue: &Voulue, sauf: &BTreeSet<u16>, depuis: Instant) -> Option<Avis> {
        let mut etat = verrou(&self.etat);
        let garde = etat.garde(&self.lire_prise);
        let bloques = etat.bloques(vues, depuis);
        let compte = etat.compte.as_ref()?;
        let attendus = etat.attendent.iter().filter_map(|une| une.qui).collect();
        let autour = Autour {
            vues,
            sauf,
            attendus: &attendus,
            bloques,
            maintenant: Instant::now(),
        };
        let (poids, ram) = (etat.poids, (self.lire_memoire)());
        let delaissees: f64 = compte
            .delaissees(autour)
            .into_iter()
            .map(|jetons| poids.de(jetons))
            .sum();
        // Une conversation qui revient de la mémoire vive y rend aussitôt la place qu'une autre vient d'y prendre.
        let (limite, marge) = if compte.est_rangee(voulue.qui) {
            (etat.vive.permise, marge(ram) / 2.0)
        } else {
            (etat.vive.remplie, marge(ram))
        };
        let rangeable = |jetons: u64| {
            let elle = poids.de(jetons);
            // Plein, le moteur jette d'abord les plus anciennes.
            let jetees = (garde + elle - etat.vive.permise).clamp(0.0, delaissees);
            garde + elle - delaissees <= limite && ram.libre + jetees - elle >= marge
        };
        Some(compte.juger(voulue, autour, rangeable))
    }

    /// Attend que cette demande puisse partir, et range ce qu'il faut. `vider` : reçoit chaque place vidée. Rien : personne à
    /// compter, arrêtée, ou un moteur qui ne répond pas ; elle part alors comme elle veut.
    pub(super) async fn partir(
        self: &Arc<Self>,
        porte: &Porte,
        voulue: Voulue,
        vider: impl Fn(u16),
        arret: &Annulation,
    ) -> Option<Depart> {
        let tour = self.inscrire(&voulue);
        loop {
            let bouge = self.bouge.notified();
            if tour.vient() {
                let seul = self.etroite.lock().await;
                let mut sauf = BTreeSet::new();
                // Un autre, plus pressé, a pu arriver entre deux rangements.
                while tour.vient() {
                    let vues = porte.vues().await?;
                    match self.juger(&vues, &voulue, &sauf, tour.depuis)? {
                        Avis::Partir => return self.donner(porte, &voulue, &vues),
                        Avis::Attendre => break,
                        Avis::Manquer => {
                            tour.reculer();
                            break;
                        }
                        avis @ (Avis::Ranger(place) | Avis::Effacer(place)) => {
                            sauf.insert(place);
                            let tenait = vues.get(usize::from(place)).map_or(0, |vue| vue.jetons);
                            if self.liberer(porte, avis, tenait).await {
                                vider(place);
                            }
                        }
                    }
                    if arret.est_annulee() {
                        return None;
                    }
                }
                drop(seul);
            }
            tokio::select! {
                () = bouge => {}
                () = tokio::time::sleep(REGARD) => {}
                () = arret.annulee() => return None,
            }
        }
    }

    async fn liberer(&self, porte: &Porte, avis: Avis, jetons: u64) -> bool {
        let depart = Instant::now();
        let (place, fait) = match avis {
            Avis::Ranger(place) => (place, porte.ranger(place).await),
            Avis::Effacer(place) => (place, porte.effacer(place).await),
            Avis::Partir | Avis::Attendre | Avis::Manquer => return false,
        };
        if let Some(compte) = verrou(&self.etat).compte.as_mut().filter(|_| fait) {
            match avis {
                Avis::Ranger(_) => compte.ranger(place, jetons, Instant::now()),
                Avis::Effacer(_) | Avis::Partir | Avis::Attendre | Avis::Manquer => compte.effacer(place),
            }
        }
        let quoi = match (avis, fait) {
            (_, false) => "pas voulu se défaire d'une conversation",
            (Avis::Effacer(_), _) => "effacé une conversation",
            _ => "rangé une conversation en mémoire vive",
        };
        tracing::info!(
            "Le modèle a {quoi} : place {place}, {jetons} jetons, {:.2} s",
            depart.elapsed().as_secs_f64()
        );
        fait
    }

    fn donner(self: &Arc<Self>, porte: &Porte, voulue: &Voulue, vues: &[Vue]) -> Option<Depart> {
        let tenait = vues.get(usize::from(voulue.place)).map_or(0, |vue| vue.jetons);
        let (revient, ouverture) = {
            let mut etat = verrou(&self.etat);
            let revient = etat.compte.as_mut()?.partir(voulue, tenait, Instant::now());
            etat.avance = Some(Instant::now());
            (revient, etat.ouverture)
        };
        let fini = Annulation::new();
        tokio::spawn(self.clone().recompter(porte.clone(), *voulue, fini.clone()));
        Some(Depart {
            reserve: self.clone(),
            ouverture,
            place: voulue.place,
            revient,
            fini,
        })
    }

    /// Une réponse qui s'allonge garde sa place : ce qui est au repos est rangé avant que la réserve ne soit pleine.
    async fn recompter(self: Arc<Self>, porte: Porte, voulue: Voulue, fini: Annulation) {
        loop {
            tokio::select! {
                () = tokio::time::sleep(RECOMPTE) => {}
                () = fini.annulee() => return,
            }
            let Some(vues) = porte.vues().await else { continue };
            let tient = vues.get(usize::from(voulue.place)).map_or(0, |vue| vue.jetons);
            let grandit = match &mut verrou(&self.etat).compte {
                Some(compte) if !fini.est_annulee() => compte.grandir(voulue.place, tient, REPONSE),
                Some(_) | None => return,
            };
            if !grandit {
                continue;
            }
            let _seul = self.etroite.lock().await;
            let elle = Voulue {
                jetons: tient + REPONSE,
                ..voulue
            };
            let mut sauf = BTreeSet::from([voulue.place]);
            while let Some(vues) = porte.vues().await {
                let Some(avis @ (Avis::Ranger(place) | Avis::Effacer(place))) =
                    self.juger(&vues, &elle, &sauf, Instant::now())
                else {
                    break;
                };
                sauf.insert(place);
                let tenait = vues.get(usize::from(place)).map_or(0, |vue| vue.jetons);
                self.liberer(&porte, avis, tenait).await;
            }
        }
    }
}

#[cfg(test)]
mod essais;
