//! L'ordinateur reste éveillé tant qu'une garde est tenue : la veille attend la fin d'une création. L'écran, lui,
//! peut s'éteindre.
//!
//! - Les gardes se comptent : la demande part au système avec la première, et revient `REPIT` après la dernière, le
//!   temps que la suivante parte (série, film, file). Une garde reprise entre-temps : rien n'est rendu.
//! - Windows : `PowerCreateRequest` et `PowerRequestSystemRequired`, qui valent pour le processus
//!   (`SetThreadExecutionState` vaut pour un fil, et tokio change les travaux de fil). La raison se lit dans
//!   `powercfg /requests`. Un échec est une ligne au journal, jamais une création gênée.
//! - Linux et Mac : la garde existe et ne fait rien ; l'ordinateur suit ses réglages de veille.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

/// Le temps laissé, après la dernière garde, à la création suivante. Entre deux, Windows compte depuis la dernière
/// action de l'utilisateur : une demande rendue quelques secondes suffit à l'endormir. C'est le temps au bout duquel
/// Axolithe tient déjà qu'aucune image suivante ne vient.
pub const REPIT: Duration = Duration::from_secs(60);

/// Ce qui retient la veille : le système, ou ce qu'un essai met à sa place. `retenir` et `rendre` alternent.
pub trait Veille: Send + Sync + 'static {
    fn retenir(&self);
    fn rendre(&self);
}

#[derive(Default)]
struct Compte {
    gardes: usize,
    retenue: bool,
    /// Change à chaque garde prise ou rendue : un répit dépassé par l'une d'elles ne rend rien.
    numero: u64,
}

struct Interieur {
    veille: Box<dyn Veille>,
    repit: Duration,
    compte: Mutex<Compte>,
}

impl Interieur {
    fn compte(&self) -> MutexGuard<'_, Compte> {
        self.compte.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn rendre(&self, compte: &mut Compte) {
        compte.retenue = false;
        self.veille.rendre();
    }
}

/// Ce qui compte les gardes. Se clone : toutes les copies comptent ensemble. Par défaut, rien n'est retenu.
#[derive(Clone)]
pub struct Eveil(Arc<Interieur>);

impl Eveil {
    pub fn du_systeme() -> Eveil {
        Eveil::avec(systeme::DuSysteme::default(), REPIT)
    }

    pub fn avec(veille: impl Veille, repit: Duration) -> Eveil {
        Eveil(Arc::new(Interieur {
            veille: Box::new(veille),
            repit,
            compte: Mutex::default(),
        }))
    }

    /// L'ordinateur reste éveillé tant que la garde rendue ici n'est pas lâchée.
    pub fn garder(&self) -> Garde {
        let mut compte = self.0.compte();
        compte.gardes += 1;
        compte.numero += 1;
        if !compte.retenue {
            compte.retenue = true;
            self.0.veille.retenir();
        }
        Garde(self.0.clone())
    }
}

impl Default for Eveil {
    fn default() -> Eveil {
        struct Rien;
        impl Veille for Rien {
            fn retenir(&self) {}
            fn rendre(&self) {}
        }
        Eveil::avec(Rien, Duration::ZERO)
    }
}

/// Une garde : lâchée (la création finie, ratée, arrêtée, ou sa tâche en panique), elle se décompte.
#[must_use = "lâchée aussitôt, elle ne retient rien"]
pub struct Garde(Arc<Interieur>);

impl Drop for Garde {
    fn drop(&mut self) {
        let mut compte = self.0.compte();
        compte.gardes -= 1;
        compte.numero += 1;
        if compte.gardes > 0 {
            return;
        }
        let numero = compte.numero;
        let interieur = self.0.clone();
        // Un fil à part : une garde se lâche aussi hors de tokio.
        let repit = !self.0.repit.is_zero()
            && std::thread::Builder::new()
                .name("axolithe-veille".into())
                .spawn(move || {
                    std::thread::sleep(interieur.repit);
                    let mut compte = interieur.compte();
                    if compte.numero == numero && compte.retenue {
                        interieur.rendre(&mut compte);
                    }
                })
                .is_ok();
        if !repit {
            self.0.rendre(&mut compte);
        }
    }
}

#[cfg(windows)]
mod systeme {
    use std::io;
    use std::sync::{Mutex, PoisonError};

    use axolithe_core::Code;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Power::{
        PowerClearRequest, PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest,
    };
    use windows_sys::Win32::System::Threading::{
        POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
    };

    /// `POWER_REQUEST_CONTEXT_VERSION` (winnt.h).
    const VERSION_DU_CONTEXTE: u32 = 0;

    /// La demande faite à Windows. Sa poignée, fermée avec elle ; Windows la ferme aussi à la mort du processus.
    pub(super) struct Demande(HANDLE);

    // SAFETY : la poignée d'une demande d'alimentation appartient au processus, pas à un fil.
    unsafe impl Send for Demande {}

    impl Demande {
        /// L'ordinateur retenu éveillé jusqu'à ce que la demande soit lâchée.
        pub(super) fn faire() -> io::Result<Demande> {
            let mut raison: Vec<u16> = axolithe_core::textes::texte(Code::VeilleRaison, &[])
                .encode_utf16()
                .chain([0])
                .collect();
            let contexte = REASON_CONTEXT {
                Version: VERSION_DU_CONTEXTE,
                Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
                Reason: REASON_CONTEXT_0 {
                    SimpleReasonString: raison.as_mut_ptr(),
                },
            };
            // SAFETY : le contexte et sa phrase finie par un zéro vivent pendant l'appel ; Windows en garde une copie.
            let poignee = unsafe { PowerCreateRequest(&contexte) };
            if poignee == INVALID_HANDLE_VALUE {
                return Err(io::Error::last_os_error());
            }
            let demande = Demande(poignee);
            // SAFETY : la poignée vient d'être créée et n'est pas fermée.
            if unsafe { PowerSetRequest(demande.0, PowerRequestSystemRequired) } == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(demande)
        }

        /// La demande retirée, sa poignée fermée par `drop`.
        pub(super) fn retirer(self) -> io::Result<()> {
            // SAFETY : la poignée reste ouverte tant que `self` vit.
            if unsafe { PowerClearRequest(self.0, PowerRequestSystemRequired) } == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }
    }

    impl Drop for Demande {
        fn drop(&mut self) {
            // SAFETY : la poignée est à elle seule, fermée une fois.
            unsafe { CloseHandle(self.0) };
        }
    }

    #[derive(Default)]
    pub(super) struct DuSysteme(Mutex<Option<Demande>>);

    impl super::Veille for DuSysteme {
        fn retenir(&self) {
            match Demande::faire() {
                Ok(demande) => *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(demande),
                Err(erreur) => tracing::warn!("veille de l'ordinateur non retenue : {erreur}"),
            }
        }

        fn rendre(&self) {
            let demande = self.0.lock().unwrap_or_else(PoisonError::into_inner).take();
            if let Some(Err(erreur)) = demande.map(Demande::retirer) {
                tracing::warn!("veille de l'ordinateur non rendue : {erreur}");
            }
        }
    }
}

#[cfg(not(windows))]
mod systeme {
    #[derive(Default)]
    pub(super) struct DuSysteme;

    impl super::Veille for DuSysteme {
        fn retenir(&self) {}
        fn rendre(&self) {}
    }
}

#[cfg(test)]
mod essais {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;

    /// Une veille comptée : combien de fois retenue, combien rendue.
    #[derive(Clone, Default)]
    struct Comptee(Arc<(AtomicU32, AtomicU32)>);

    impl Comptee {
        fn lue(&self) -> (u32, u32) {
            (self.0.0.load(Ordering::SeqCst), self.0.1.load(Ordering::SeqCst))
        }
    }

    impl Veille for Comptee {
        fn retenir(&self) {
            self.0.0.fetch_add(1, Ordering::SeqCst);
        }
        fn rendre(&self) {
            self.0.1.fetch_add(1, Ordering::SeqCst);
        }
    }

    #[test]
    fn plusieurs_gardes_se_comptent() {
        let veille = Comptee::default();
        let eveil = Eveil::avec(veille.clone(), Duration::ZERO);
        let premiere = eveil.garder();
        let seconde = eveil.clone().garder();
        assert_eq!(veille.lue(), (1, 0));
        drop(premiere);
        assert_eq!(veille.lue(), (1, 0));
        drop(seconde);
        assert_eq!(veille.lue(), (1, 1));
        drop(eveil.garder());
        assert_eq!(veille.lue(), (2, 2));
    }

    #[test]
    fn une_garde_est_rendue_meme_apres_une_panique() {
        let veille = Comptee::default();
        let eveil = Eveil::avec(veille.clone(), Duration::ZERO);
        let tombee = std::thread::spawn(move || {
            let _garde = eveil.garder();
            std::panic::resume_unwind(Box::new("panique voulue"));
        })
        .join();
        assert!(tombee.is_err());
        assert_eq!(veille.lue(), (1, 1));
    }

    #[test]
    fn la_garde_suivante_prise_pendant_le_repit_ne_lache_rien() {
        let veille = Comptee::default();
        // Large : la garde suivante doit être prise avant sa fin, même sur une machine chargée.
        let repit = Duration::from_secs(1);
        let eveil = Eveil::avec(veille.clone(), repit);
        drop(eveil.garder());
        assert_eq!(veille.lue(), (1, 0), "pas rendue avant le répit");
        let suivante = eveil.garder();
        std::thread::sleep(repit * 2);
        assert_eq!(veille.lue(), (1, 0), "le répit dépassé ne rend rien sous une garde");
        drop(suivante);
        axolithe_essais::attendre_ici("la veille rendue après le répit", || match veille.lue() {
            (1, 1) => Ok(()),
            vue => Err(format!("{vue:?}")),
        });
    }

    #[cfg(windows)]
    #[test]
    fn windows_prend_la_demande_et_la_rend() {
        systeme::Demande::faire().unwrap().retirer().unwrap();
    }
}
