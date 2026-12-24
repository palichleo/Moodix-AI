//! Attendre une commande partie : sa fin, son délai ou l'arrêt de l'utilisateur, ce qu'elle écrit entre-temps, et ce que le
//! modèle en lira. Celle qui ne finit pas continue comme un programme, si elle le peut.

use std::path::Path;
use std::time::{Duration, Instant};

use super::direct::{self, Direct};
use super::flux::Tampon;
use super::{DELAI_MAX_MS, Lancer, sortie};
use crate::accord::Contexte;
use crate::outil::{Echec, FinDeCommande, Rendu};
use crate::programmes::{Acces, Etat, Partie, Programme, Vu, textes};
use crate::taille::{borner_vers, coupure_avant};

/// Après la fin d'une commande, le temps laissé à la lecture de ses dernières lignes.
const DERNIERES_LIGNES: Duration = Duration::from_secs(2);

/// Les premières lignes d'un programme qui vient de partir, au plus.
const PREMIERES_LIGNES: usize = 4096;

/// Une commande qui annonce un site ouvert sur cet ordinateur, puis se tait aussi longtemps, ne finira pas d'elle-même : elle
/// continue comme au bout de son délai, sans le faire attendre.
const SITE_OUVERT: Duration = Duration::from_secs(10);

/// Pourquoi on n'attend plus la commande.
enum Fin {
    Finie(Option<i32>),
    Delai,
    /// Un site ouvert (`SITE_OUVERT`), et une place pour qu'il continue.
    Site,
    Arret,
}

/// Le silence d'une commande.
struct Silence {
    ecrits: usize,
    depuis: Instant,
    vu: bool,
}

impl Silence {
    fn new() -> Self {
        Silence {
            ecrits: 0,
            depuis: Instant::now(),
            vu: false,
        }
    }

    /// Vrai une fois par silence, quand il dure depuis `SITE_OUVERT` ; `ecrits` : tout ce qu'elle a écrit, en octets.
    fn dure(&mut self, ecrits: usize) -> bool {
        if ecrits != self.ecrits {
            (self.ecrits, self.depuis, self.vu) = (ecrits, Instant::now(), false);
        }
        let dure = !self.vu && self.depuis.elapsed() >= SITE_OUVERT;
        self.vu |= dure;
        dure
    }
}

/// Ce qui reste à regarder une fois la commande finie (`changements::Temoin::commande`).
pub(super) type Finie = Option<Box<dyn FnOnce() + Send>>;

pub(super) async fn regarder(finie: Finie) {
    if let Some(finie) = finie {
        let _ = tokio::task::spawn_blocking(finie).await;
    }
}

impl Lancer {
    /// Attend la fin de la commande, ou son délai : elle continue alors comme un programme si elle le peut, sinon elle est
    /// arrêtée. Un site ouvert n'attend pas son délai.
    pub(super) async fn attendre(
        &self,
        ligne: &str,
        dossier: &Path,
        mut partie: Partie,
        delai: u64,
        finie: Finie,
        contexte: &Contexte<'_>,
    ) -> Result<Rendu, Echec> {
        let page = partie.page;
        let mut en_direct = Direct::new(page);
        let limite = tokio::time::Instant::now() + Duration::from_millis(delai);
        let mut silence = Silence::new();
        let mut sans_place = String::new();
        let fin = loop {
            let fin = {
                let attente = partie.enfant.attendre();
                let limite = tokio::time::sleep_until(limite);
                tokio::pin!(attente, limite);
                loop {
                    tokio::select! {
                        biased;
                        () = contexte.annulation.annulee() => break Fin::Arret,
                        fin = &mut attente => break Fin::Finie(fin.ok().and_then(|fin| fin.code())),
                        () = &mut limite => break Fin::Delai,
                        () = tokio::time::sleep(direct::PAS), if contexte.ecoute.is_some() || self.programmes.is_some() => {
                            let ecrit = partie.ecrit.lock().await;
                            if let Some(ecoute) = contexte.ecoute {
                                en_direct.dire(&ecrit.octets, false, ecoute);
                            }
                            if let Some(acces) = &self.programmes
                                && silence.dure(ecrit.octets.len() + ecrit.perdus)
                                && acces.annonce_un_site(&ecrit.octets, page)
                                && acces.place().is_ok()
                            {
                                break Fin::Site;
                            }
                        }
                    }
                }
            };
            let (Fin::Delai | Fin::Site, Some(acces)) = (&fin, &self.programmes) else {
                break fin;
            };
            let ecrits = partie.ecrit.lock().await.octets.clone();
            let passees = match fin {
                Fin::Delai => Duration::from_millis(delai),
                Fin::Site | Fin::Finie(_) | Fin::Arret => partie.debut.elapsed(),
            };
            match self.continuer(acces, ligne, dossier, partie, &ecrits, passees).await {
                Ok(rendu) => {
                    if let Some(ecoute) = contexte.ecoute {
                        en_direct.dire(&ecrits, true, ecoute);
                    }
                    regarder(finie).await;
                    return Ok(rendu);
                }
                Err(echec) => {
                    let raison;
                    (raison, partie) = *echec;
                    // La place d'un site vient d'être prise : il a encore tout son délai.
                    if matches!(fin, Fin::Delai) {
                        sans_place = textes::sans_place(&raison.0);
                        break fin;
                    }
                }
            }
        };
        let Partie {
            mut enfant,
            ecrit,
            lecteurs,
            debut,
            ..
        } = partie;
        let code = match fin {
            Fin::Finie(code) => code,
            // Elle et tout ce qu'elle a lancé.
            Fin::Delai | Fin::Site | Fin::Arret => enfant.tuer().await.ok().and_then(|fin| fin.code()),
        };
        for lecteur in lecteurs {
            let _ = tokio::time::timeout(DERNIERES_LIGNES, lecteur).await;
        }
        // Réussie, ratée, arrêtée ou au bout de son temps : elle ne touche plus à rien.
        if finie.is_some() {
            enfant.attendre_arbre(DERNIERES_LIGNES).await;
            regarder(finie).await;
        }
        if matches!(fin, Fin::Arret) {
            return Err(Echec::new("Command stopped by the user."));
        }
        let Tampon { octets, perdus, .. } = ecrit.lock().await.prendre();
        if let Some(ecoute) = contexte.ecoute {
            en_direct.dire(&octets, true, ecoute);
        }
        let mut sortie = sortie::texte(&octets, page).replace("\r\n", "\n").trim_end().to_owned();
        if perdus > 0 {
            sortie.push_str(&format!("\n[{perdus} more bytes of output were not captured]"));
        }
        let ecart = if sortie.is_empty() { "" } else { "\n\n" };
        let secondes = debut.elapsed().as_secs_f64();
        let resultat = match fin {
            Fin::Delai | Fin::Site => format!(
                "{sortie}{ecart}[Command timed out after {} s and was stopped.{sans_place} It may have done part of its work. Do not run it again blindly: first check the current state (read the files it writes, list the folder), then do only what is still missing. Pass a larger timeout (max {DELAI_MAX_MS} ms) if it needs more time.]",
                delai.div_ceil(1000)
            ),
            Fin::Finie(Some(0)) if sortie.is_empty() => format!("(no output, exit code 0, {secondes:.1} s)"),
            Fin::Finie(Some(0)) => sortie,
            Fin::Finie(_) | Fin::Arret => {
                let code = code.map_or("unknown".into(), |code| code.to_string());
                format!("{sortie}{ecart}[exit code {code}, {secondes:.1} s]")
            }
        };
        Ok(Rendu::Commande {
            texte: self.limites.borner(&resultat),
            fin: match fin {
                Fin::Delai | Fin::Site => FinDeCommande::Delai,
                Fin::Finie(_) | Fin::Arret => FinDeCommande::Code(code),
            },
        })
    }

    /// Une commande au bout de son délai, ou qui a ouvert un site, devient un programme ; `ecrits` : ce qu'elle a déjà écrit, en
    /// `passees`.
    async fn continuer(
        &self,
        acces: &Acces,
        ligne: &str,
        dossier: &Path,
        partie: Partie,
        ecrits: &[u8],
        passees: Duration,
    ) -> Result<Rendu, Box<(Echec, Partie)>> {
        let page = partie.page;
        let place = match acces.place() {
            Ok(place) => place,
            Err(raison) => return Err(Box::new((raison, partie))),
        };
        let programme = acces.suivre(place, ligne, dossier, partie, true).await?;
        let sortie = sortie::texte(ecrits, page).replace("\r\n", "\n").trim_end().to_owned();
        let sortie = borner_vers(
            &sortie,
            &textes::ou_est_le_reste(&programme.fichier),
            self.limites.octets,
        );
        let ecart = if sortie.is_empty() { "" } else { "\n\n" };
        let dit = textes::continue_(&programme.vue(), &programme.fichier, passees.as_secs_f64().ceil());
        Ok(Rendu::Commande {
            texte: format!("{sortie}{ecart}{dit}"),
            fin: FinDeCommande::Continue(programme.numero),
        })
    }

    /// Un programme lancé pour durer : regardé un instant, puis laissé.
    pub(super) async fn laisser_tourner(
        &self,
        acces: &Acces,
        programme: &Programme,
        contexte: &Contexte<'_>,
    ) -> Result<Rendu, Echec> {
        let vu = acces.observer(programme, contexte.annulation).await;
        if matches!(vu, Vu::Arrete) {
            return Err(Echec::new("Command stopped by the user."));
        }
        let ecrit = tokio::fs::read(&programme.fichier).await.unwrap_or_default();
        let ecrit = String::from_utf8_lossy(&ecrit).trim_end().to_owned();
        if let Some(ecoute) = contexte.ecoute
            && !ecrit.is_empty()
        {
            ecoute.sortie(&ecrit[..coupure_avant(&ecrit, direct::EN_DIRECT_MAX)]);
        }
        let borner = |max| borner_vers(&ecrit, &textes::ou_est_le_reste(&programme.fichier), max);
        let vue = programme.vue();
        Ok(match vu {
            Vu::Fini(etat) => {
                let sortie = borner(self.limites.octets);
                let ecart = if sortie.is_empty() { "" } else { "\n\n" };
                let code = match etat {
                    Etat::Fini(code) => code,
                    Etat::Arrete(_) | Etat::EnCours => None,
                };
                let dit = textes::deja_fini(&vue, programme.age().as_secs_f64());
                Rendu::Commande {
                    texte: format!("{sortie}{ecart}{dit}"),
                    fin: FinDeCommande::Code(code),
                }
            }
            Vu::Continue | Vu::Arrete => Rendu::Commande {
                texte: textes::lance(&vue, &programme.fichier, &borner(PREMIERES_LIGNES)),
                fin: FinDeCommande::Continue(programme.numero),
            },
        })
    }
}
