//! La dictée et la voix, invitées des cartes du modèle de chat : absentes quand il s'ouvre, elles viendront à côté de lui.
//! Une place de plus (`places.rs`) ne prend pas la leur. À une carte où elles n'auraient déjà pas tenu, rien ne change.

use std::sync::Arc;

use axolithe_machine::affectation::dictee::demande;
use axolithe_models::placement::Memoire;

use super::Moteur;
use crate::dictee::Dictee;
use crate::voix::Voix;

pub(super) struct Invites {
    dictee: Arc<Dictee>,
    voix: Arc<Voix>,
}

/// Ce qu'une invitée prendra, et ce qu'il lui faut trouver de libre sur chaque carte ; rien : elle n'y va pas.
#[derive(Debug, Clone, PartialEq)]
pub struct Invitee {
    pub prend: f64,
    pub demande: Vec<Option<f64>>,
}

/// Les cartes du modèle, dans l'ordre où il les voit, puis les autres ; et qui y viendra, dans cet ordre.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Logis {
    pub libres: Vec<f64>,
    pub invitees: Vec<Invitee>,
}

impl Logis {
    /// Lesquelles ont leur place à côté d'un modèle qui prend tant sur chacune de ses cartes : l'une après l'autre, sur la plus
    /// libre de celles qui les tiennent.
    fn logees(&self, prises: &[f64]) -> Vec<bool> {
        let mut restes = self.libres.clone();
        for (reste, prise) in restes.iter_mut().zip(prises) {
            *reste -= prise;
        }
        let loger = |invitee: &Invitee| {
            let cartes = restes.iter_mut().zip(&invitee.demande);
            let tiennent = cartes.filter(|(reste, demande)| demande.is_some_and(|demande| **reste >= demande));
            let choisie = tiennent.max_by(|une, autre| une.0.total_cmp(autre.0));
            choisie.map(|(reste, _)| *reste -= invitee.prend).is_some()
        };
        self.invitees.iter().map(loger).collect()
    }

    /// Celles qui ont leur place à côté de `une` l'ont-elles encore à côté d'`autre` ?
    pub fn garde(&self, une: &[f64], autre: &[f64]) -> bool {
        let deux = self.logees(une).into_iter().zip(self.logees(autre));
        deux.into_iter().all(|(avant, apres)| apres || !avant)
    }
}

impl Moteur {
    /// Le modèle de chat, qui laisse leur place à la dictée et à la voix.
    pub fn avec_ses_invites(self: Arc<Self>, dictee: &Arc<Dictee>, voix: &Arc<Voix>) -> Arc<Self> {
        let _ = self.invites.set(Invites {
            dictee: dictee.clone(),
            voix: voix.clone(),
        });
        self
    }

    /// `cartes` : celles du modèle. Celle de la voix, quand c'en est une autre, est connue aussi : la dictée peut y aller.
    pub(super) async fn logis(&self, mut cartes: Vec<(Option<String>, Memoire)>) -> Logis {
        let Some(Invites { dictee, voix }) = self.invites.get() else {
            return Logis::default();
        };
        let (dictee, a_dire) = (dictee.a_loger(), voix.a_loger());
        if dictee.is_none() && a_dire.is_none() {
            return Logis::default();
        }
        let de_la_voix = voix.moteur().sa_carte().await;
        // Une carte que personne ne nomme est la seule.
        let la_sienne = |carte: &Option<String>| carte.is_none() || de_la_voix.is_none() || *carte == de_la_voix;
        if !cartes.iter().any(|(carte, _)| la_sienne(carte))
            && let Some(lue) = (self.options.lire_carte)(de_la_voix.clone()).await
        {
            cartes.push((de_la_voix.clone(), lue.memoire()));
        }
        let dictee = dictee.map(|prend| Invitee {
            prend,
            demande: cartes
                .iter()
                .map(|(_, carte)| Some(demande(prend, carte.totale)))
                .collect(),
        });
        let voix = a_dire.map(|octets| Invitee {
            prend: octets,
            demande: cartes
                .iter()
                .map(|(carte, _)| la_sienne(carte).then_some(octets))
                .collect(),
        });
        Logis {
            libres: cartes.iter().map(|(_, carte)| carte.libre).collect(),
            // On parle, puis Axolithe répond.
            invitees: dictee.into_iter().chain(voix).collect(),
        }
    }

    /// La carte que le serveur donne à ce moteur ; rien : la seule, ou aucune.
    async fn sa_carte(&self) -> Option<String> {
        let cartes = self.options.cartes.as_ref()?;
        cartes().await?.card
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    const GIO: f64 = 1024.0 * 1024.0 * 1024.0;

    fn logis(libres: &[f64], invitees: &[(f64, &[f64])]) -> Logis {
        let invitee = |(prend, demande): &(f64, &[f64])| Invitee {
            prend: prend * GIO,
            demande: demande
                .iter()
                .map(|octets| (*octets > 0.0).then_some(octets * GIO))
                .collect(),
        };
        Logis {
            libres: libres.iter().map(|libre| libre * GIO).collect(),
            invitees: invitees.iter().map(invitee).collect(),
        }
    }

    fn garde(logis: &Logis, une: &[f64], autre: &[f64]) -> bool {
        let octets = |prises: &[f64]| -> Vec<f64> { prises.iter().map(|prise| prise * GIO).collect() };
        logis.garde(&octets(une), &octets(autre))
    }

    #[test]
    fn la_voix_garde_sa_place_et_n_en_refuse_pas_une_qu_elle_n_avait_pas() {
        let voix = logis(&[24.0], &[(3.2, &[3.2])]);
        // Il restait 3,8 Gio : 3,3 lui suffisent encore, 3,0 non.
        assert!(garde(&voix, &[20.2], &[20.7]));
        assert!(!garde(&voix, &[20.2], &[21.0]));
        // Il n'en restait déjà que 3.
        assert!(garde(&voix, &[21.0], &[22.5]));
        assert!(garde(&Logis::default(), &[20.2], &[23.0]), "personne ne vient");
    }

    #[test]
    fn l_une_apres_l_autre_sur_la_plus_libre() {
        // La dictée demande 5 Gio et en prend 4 ; la voix, 3,2.
        let deux: &[(f64, &[f64])] = &[(4.0, &[5.0]), (3.2, &[3.2])];
        assert_eq!(logis(&[24.0], deux).logees(&[16.0 * GIO]), [true, true]);
        assert_eq!(logis(&[24.0], deux).logees(&[17.0 * GIO]), [true, false]);
        assert_eq!(logis(&[24.0], deux).logees(&[20.0 * GIO]), [false, true]);
        assert!(
            !garde(&logis(&[24.0], deux), &[16.0], &[17.0]),
            "la voix n'y serait plus"
        );
        assert!(
            !garde(&logis(&[24.0], deux), &[17.0], &[20.0]),
            "la dictée n'y serait plus"
        );
        // Une autre carte, vide : la dictée y va, et la voix aussi quand c'est la sienne. Le modèle peut remplir la sienne.
        let ailleurs: &[(f64, &[f64])] = &[(4.0, &[5.0, 5.0]), (3.2, &[0.0, 3.2])];
        assert!(garde(&logis(&[24.0, 11.0], ailleurs), &[16.0], &[23.0]));
        let ici: &[(f64, &[f64])] = &[(4.0, &[5.0, 5.0]), (3.2, &[3.2, 0.0])];
        assert!(!garde(&logis(&[24.0, 11.0], ici), &[16.0], &[23.0]));
    }
}
