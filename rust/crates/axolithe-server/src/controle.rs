//! Qui conduit le serveur (`GET /api/lifecycle`) : la fenêtre d'Axolithe, ou `axolithe --navigateur` dans son terminal.
//!
//! Le flux dit `{"state":"running"}` à son ouverture puis toutes les dix secondes ; à l'arrêt, une fois tout fermé,
//! une dernière ligne : `{"state":"restarting"}` quand l'arrêt est une relance ou une mise à jour (`annoncer_relance`),
//! `{"state":"stopped"}` sinon. Un seul flux à la fois (409 ensuite), comme avant.
//!
//! Ce qui change avec le programme unique : la fenêtre et le serveur sont deux processus, et la fenêtre peut planter
//! sans arrêter une création. Le flux perdu sans dernière ligne n'arrête donc plus le serveur aussitôt : une
//! reconnexion est attendue deux secondes, puis le serveur finit ce qui tourne, et s'arrête quand plus rien n'a
//! tourné ni personne ne l'a repris pendant `apres_perte` (la fenêtre rouverte entre-temps le retrouve). Un serveur
//! lancé pour une fenêtre (`axolithe serve --controle`) s'arrête aussi si aucune ne le prend dans ses quinze premières
//! secondes (la fenêtre a planté avant).

use std::convert::Infallible;
use std::ffi::OsString;
use std::fmt;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, Weak};
use std::time::{Duration, Instant};

use axolithe_core::chemins::Dossiers;
use axolithe_core::{Annulation, Code, Probleme};
use axum::body::{Body, Bytes};
use tokio::sync::watch;

use crate::etat::{Etat, Interieur};
use crate::routes::systeme::occupe;

/// Ce qu'une relance demande : remplacer le serveur de ce port et de ce dossier, quand il ne fait plus rien.
#[derive(Debug, Clone)]
pub struct DemandeDeRelance {
    pub port: u16,
    pub dossiers: Dossiers,
    /// « Redémarrer » : même si les fichiers n'ont pas changé.
    pub redemarrer: bool,
    /// Le serveur à remplacer est conduit par une fenêtre : son remplaçant l'attend aussi (`--controle`).
    pub controle: bool,
}

impl DemandeDeRelance {
    /// Les arguments d'`axolithe relancer`, qui remplace ce serveur.
    pub fn arguments(&self) -> Vec<OsString> {
        let mut arguments: Vec<OsString> = vec![
            "relancer".into(),
            "--port".into(),
            self.port.to_string().into(),
            "--data-dir".into(),
            self.dossiers.donnees.clone().into(),
            "--models-dir".into(),
            self.dossiers.modeles.clone().into(),
            "--public-dir".into(),
            self.dossiers.page.clone().into(),
        ];
        if self.redemarrer {
            arguments.push("--redemarrer".into());
        }
        if self.controle {
            arguments.push("--controle".into());
        }
        arguments
    }
}

type Lancer = dyn Fn(&DemandeDeRelance) -> std::io::Result<()> + Send + Sync;

/// Ce qui lance le relanceur : le programme lui-même par défaut ; les essais donnent le leur.
#[derive(Clone)]
pub struct Relanceur(Arc<Lancer>);

impl Relanceur {
    pub fn new(relancer: impl Fn(&DemandeDeRelance) -> std::io::Result<()> + Send + Sync + 'static) -> Self {
        Relanceur(Arc::new(relancer))
    }

    /// Lance le relanceur pour `demande`.
    pub fn lancer(&self, demande: &DemandeDeRelance) -> std::io::Result<()> {
        (self.0)(demande)
    }

    /// `axolithe relancer …`, ce programme-ci, lancé à part : il survit à ce serveur, qu'il arrête.
    pub fn programme() -> Self {
        Relanceur::new(|demande| {
            let programme = std::env::current_exe()?;
            axolithe_machine::processus::lancer_detache(&programme, &demande.arguments(), None).map(drop)
        })
    }
}

impl Default for Relanceur {
    fn default() -> Self {
        Relanceur::programme()
    }
}

impl fmt::Debug for Relanceur {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Relanceur")
    }
}

/// Les règles du contrôle ; les essais raccourcissent les temps.
#[derive(Debug, Clone)]
pub struct ReglesControle {
    /// Lancé pour une fenêtre (`--controle`) : il s'arrête si aucune ne le prend à temps, et démarre le modèle de
    /// chat enregistré (l'ancien `ATELIER_MANAGED_LAUNCH`).
    pub pour_une_fenetre: bool,
    pub battement: Duration,
    pub reconnexion: Duration,
    pub premiere_attente: Duration,
    pub apres_perte: Duration,
    pub relanceur: Relanceur,
}

impl Default for ReglesControle {
    fn default() -> Self {
        ReglesControle {
            pour_une_fenetre: false,
            battement: Duration::from_secs(10),
            reconnexion: Duration::from_secs(2),
            premiere_attente: Duration::from_secs(15),
            apres_perte: Duration::from_secs(60),
            relanceur: Relanceur::default(),
        }
    }
}

/// Comment le flux finit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Fin {
    Arrete,
    Relance,
}

impl Fin {
    fn ligne(self) -> &'static str {
        match self {
            Fin::Arrete => "{\"state\":\"stopped\"}\n",
            Fin::Relance => "{\"state\":\"restarting\"}\n",
        }
    }
}

const EN_MARCHE: &str = "{\"state\":\"running\"}\n";

pub struct Controle {
    regles: ReglesControle,
    arret: Annulation,
    /// Ce qui dit si quelque chose tourne.
    etat: OnceLock<Weak<Interieur>>,
    tenu: AtomicBool,
    deja: AtomicBool,
    relance: AtomicBool,
    /// Le numéro du dernier flux ouvert : une perte ancienne ne compte plus une fois repris.
    tour: AtomicU64,
    fin: watch::Sender<Option<Fin>>,
}

impl Controle {
    pub fn new(regles: ReglesControle, arret: Annulation) -> Arc<Controle> {
        Arc::new(Controle {
            regles,
            arret,
            etat: OnceLock::new(),
            tenu: AtomicBool::new(false),
            deja: AtomicBool::new(false),
            relance: AtomicBool::new(false),
            tour: AtomicU64::new(0),
            fin: watch::channel(None).0,
        })
    }

    pub fn lier(&self, etat: &Etat) {
        // Lié une fois, à l'assemblage du serveur.
        let _ = self.etat.set(etat.faible());
    }

    async fn rien_ne_tourne(&self) -> bool {
        match self.etat.get().and_then(Etat::depuis) {
            Some(etat) => !occupe(&etat).await,
            None => true,
        }
    }

    pub fn regles(&self) -> &ReglesControle {
        &self.regles
    }

    /// Quelqu'un conduit le serveur maintenant (`controlled` de `/api/bootstrap`).
    pub fn tenu(&self) -> bool {
        self.tenu.load(Ordering::SeqCst)
    }

    /// Quelqu'un l'a conduit une fois au moins (une mise à jour le relance alors conduit, étape 9).
    pub fn deja_tenu(&self) -> bool {
        self.deja.load(Ordering::SeqCst)
    }

    /// L'arrêt qui vient est une relance ou une mise à jour : le flux le dira (« restarting ») et la fenêtre
    /// attendra le serveur suivant au lieu de se fermer.
    pub fn annoncer_relance(&self) {
        self.relance.store(true, Ordering::SeqCst);
    }

    /// Tout est fermé : le flux dit sa dernière ligne et finit.
    pub fn finir(&self) {
        let fin = if self.relance.load(Ordering::SeqCst) {
            Fin::Relance
        } else {
            Fin::Arrete
        };
        self.fin.send_replace(Some(fin));
    }

    /// Un serveur lancé pour une fenêtre et que personne n'a pris à temps s'arrête.
    pub fn surveiller_le_debut(self: &Arc<Self>) {
        if !self.regles.pour_une_fenetre {
            return;
        }
        let lui = self.clone();
        tokio::spawn(async move {
            tokio::select! {
                () = tokio::time::sleep(lui.regles.premiere_attente) => {}
                () = lui.arret.annulee() => return,
            }
            if !lui.deja_tenu() {
                tracing::info!("aucune fenêtre n'a pris ce serveur : il s'arrête");
                lui.arret.annuler();
            }
        });
    }

    /// Ouvre le flux du contrôle ; refusé s'il est déjà tenu, ou pendant l'arrêt.
    pub fn prendre(self: &Arc<Self>) -> Result<Body, Probleme> {
        if self.arret.est_annulee() || self.tenu.swap(true, Ordering::SeqCst) {
            return Err(Probleme::new(Code::DejaControlee));
        }
        self.deja.store(true, Ordering::SeqCst);
        let tour = self.tour.fetch_add(1, Ordering::SeqCst) + 1;
        let garde = Garde {
            controle: self.clone(),
            tour,
            fini: false,
        };
        let mut battement = tokio::time::interval(self.regles.battement);
        battement.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let fin = self.fin.subscribe();
        let flux = futures_util::stream::unfold(
            (garde, battement, fin, true),
            |(mut garde, mut battement, mut fin, premier)| async move {
                if garde.fini {
                    return None;
                }
                if premier {
                    // Le premier battement de l'intervalle part aussitôt : il est consommé ici.
                    battement.tick().await;
                    return Some((
                        Ok::<_, Infallible>(Bytes::from_static(EN_MARCHE.as_bytes())),
                        (garde, battement, fin, false),
                    ));
                }
                let ligne = loop {
                    if let Some(derniere) = *fin.borrow_and_update() {
                        garde.fini = true;
                        break derniere.ligne();
                    }
                    tokio::select! {
                        _ = battement.tick() => break EN_MARCHE,
                        changee = fin.changed() => if changee.is_err() {
                            // Le serveur est parti sans rien dire : rien de plus à écrire.
                            return None;
                        },
                    }
                };
                Some((Ok(Bytes::from_static(ligne.as_bytes())), (garde, battement, fin, false)))
            },
        );
        Ok(Body::from_stream(flux))
    }

    /// Le flux `tour` a été perdu sans sa dernière ligne.
    fn perdu(self: &Arc<Self>, tour: u64) {
        if self.tour.load(Ordering::SeqCst) == tour {
            self.tenu.store(false, Ordering::SeqCst);
        }
        if self.arret.est_annulee() || self.fin.borrow().is_some() {
            return;
        }
        let Ok(execution) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let lui = self.clone();
        execution.spawn(async move {
            tokio::time::sleep(lui.regles.reconnexion).await;
            let mut libre_depuis: Option<Instant> = None;
            loop {
                if lui.arret.est_annulee() || lui.tenu() {
                    return;
                }
                if lui.rien_ne_tourne().await {
                    let depuis = *libre_depuis.get_or_insert_with(Instant::now);
                    if depuis.elapsed() >= lui.regles.apres_perte {
                        tracing::info!("plus personne ne conduit ce serveur et rien ne tourne : il s'arrête");
                        lui.arret.annuler();
                        return;
                    }
                } else {
                    libre_depuis = None;
                }
                let pas = lui.regles.apres_perte.min(Duration::from_millis(500));
                tokio::select! {
                    () = tokio::time::sleep(pas) => {}
                    () = lui.arret.annulee() => return,
                }
            }
        });
    }
}

/// Tenue par le flux : lâchée sans sa dernière ligne, le contrôle est perdu.
struct Garde {
    controle: Arc<Controle>,
    tour: u64,
    fini: bool,
}

impl Drop for Garde {
    fn drop(&mut self) {
        if self.fini {
            if self.controle.tour.load(Ordering::SeqCst) == self.tour {
                self.controle.tenu.store(false, Ordering::SeqCst);
            }
        } else {
            self.controle.perdu(self.tour);
        }
    }
}
