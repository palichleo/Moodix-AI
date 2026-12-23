//! L'allure de l'aperçu : quand le passage suivant part, et quand il n'y en a plus. Rien n'y est réglé pour un
//! ordinateur : tout suit le temps que le passage vient de prendre sur celui-ci.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use tokio::sync::Notify;

/// Deux passages ne partent pas à moins de ceci : les mots arrivent par petits groupes, la carte se repose.
const PAS: Duration = Duration::from_millis(500);
/// Un passage plus long que ceci montre des mots dits il y a trop longtemps.
const LENT: Duration = Duration::from_secs(3);
/// Autant de passages lents de suite, et l'aperçu s'arrête : un seul peut venir d'un travail passager.
const LENTS: u32 = 2;

/// Une fenêtre de son, en secondes : la plus longue, et la plus courte où le modèle comprend encore bien.
pub const FENETRE: f64 = 8.0;
pub const FENETRE_COURTE: f64 = 4.0;
/// Un passage plus long que ceci raccourcit la fenêtre ; plus court que cela, elle s'allonge.
const TROP: Duration = Duration::from_millis(1200);
const PEU: Duration = Duration::from_millis(800);

/// La fenêtre que l'ordinateur tient, d'après son dernier passage.
pub fn fenetre(avant: f64, passage: Duration) -> f64 {
    if passage > TROP {
        (avant * 0.7).max(FENETRE_COURTE)
    } else if passage < PEU {
        (avant * 1.15).min(FENETRE)
    } else {
        avant
    }
}

/// Ce qui travaille sur l'ordinateur pendant qu'on dicte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Voisin {
    Aucun,
    /// Une création ou une réponse, ailleurs que là où la dictée tourne.
    ACote,
    /// Une création ou une réponse sur la carte où la dictée tourne.
    MemeCarte,
}

/// Le repos après un passage : la moitié de lui ; trois fois lui à côté d'un autre travail, un quart du temps est donc
/// pris au plus.
pub fn repos(passage: Duration, voisin: Voisin) -> Duration {
    let repos = match voisin {
        Voisin::Aucun => passage / 2,
        Voisin::ACote | Voisin::MemeCarte => passage * 3,
    };
    repos.max(PAS.saturating_sub(passage))
}

/// Les passages lents de suite, celui-ci compté.
pub fn lents(avant: u32, passage: Duration) -> u32 {
    if passage > LENT { avant.saturating_add(1) } else { 0 }
}

pub fn ne_suit_pas(lents: u32) -> bool {
    lents >= LENTS
}

/// Ce qui attend le moteur et passe avant l'aperçu : le texte final, une création, l'arrêt. L'aperçu en cours s'arrête
/// aussitôt, et aucun ne part tant que quelque chose attend.
#[derive(Default)]
pub struct Priorite {
    attendent: AtomicUsize,
    reveil: Notify,
}

/// Tenu tant que l'on attend.
pub struct Attente<'a>(&'a Priorite);

impl Priorite {
    pub fn demander(&self) -> Attente<'_> {
        self.attendent.fetch_add(1, Ordering::SeqCst);
        self.reveil.notify_waiters();
        Attente(self)
    }

    pub fn demandee(&self) -> bool {
        self.attendent.load(Ordering::SeqCst) > 0
    }

    /// Rend la main quand quelque chose attend le moteur.
    pub async fn attendue(&self) {
        loop {
            let reveil = self.reveil.notified();
            tokio::pin!(reveil);
            // Inscrit avant de lire le compte : une demande faite entre les deux n'est jamais manquée.
            reveil.as_mut().enable();
            if self.demandee() {
                return;
            }
            reveil.await;
        }
    }
}

impl Drop for Attente<'_> {
    fn drop(&mut self) {
        self.0.attendent.fetch_sub(1, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_repos_suit_le_passage() {
        let ms = Duration::from_millis;
        assert_eq!(repos(ms(100), Voisin::Aucun), ms(400));
        assert_eq!(repos(ms(900), Voisin::Aucun), ms(450));
        assert_eq!(repos(ms(900), Voisin::ACote), ms(2700));
    }

    #[test]
    fn la_fenetre_suit_l_ordinateur() {
        let ms = Duration::from_millis;
        assert_eq!(fenetre(FENETRE, ms(400)), FENETRE);
        assert_eq!(fenetre(FENETRE, ms(1000)), FENETRE);
        let courte = fenetre(FENETRE, ms(2000));
        assert!(courte < 6.0 && fenetre(courte, ms(2000)) < 4.1);
        assert_eq!(fenetre(FENETRE_COURTE, ms(9000)), FENETRE_COURTE);
        assert!(fenetre(courte, ms(400)) > courte);
    }

    #[test]
    fn deux_passages_lents_de_suite_l_arretent() {
        let (vite, lent) = (Duration::from_millis(800), Duration::from_millis(3200));
        assert!(!ne_suit_pas(lents(0, lent)));
        assert!(!ne_suit_pas(lents(lents(0, lent), vite)));
        assert!(ne_suit_pas(lents(lents(0, lent), lent)));
    }

    #[tokio::test]
    async fn ce_qui_attend_passe_avant() {
        let priorite = Priorite::default();
        assert!(!priorite.demandee());
        let attente = priorite.demander();
        tokio::time::timeout(Duration::from_millis(200), priorite.attendue())
            .await
            .unwrap();
        drop(attente);
        assert!(!priorite.demandee());
    }
}
