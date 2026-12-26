//! Ce qu'une commande écrit, pris dès que c'est écrit : ses deux flux dans un même tampon, dans l'ordre où elle les écrit.
//! Une commande ordinaire garde son début (`MAX_GARDE`), le reste compté. Une fois suivie comme un programme
//! (`programmes`), son tampon est vidé à mesure ; ce qu'elle écrit entre deux regards y garde son début et sa fin, et elle
//! est lue à un débit borné : un programme bavard ne prend ni la mémoire, ni le processeur, ni le disque d'Axolithe.

use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::sync::Mutex;

use super::sortie;

/// Ce qui est gardé de ce qu'une commande écrit ; le reste est compté.
const MAX_GARDE: usize = 8 * 1024 * 1024;
/// Ce qu'un programme écrit entre deux regards, gardé au plus : tant de son début, tant de sa fin.
const EN_ATTENTE: usize = 1024 * 1024;
/// Ce qui est lu d'un programme pendant `FENETRE`, au plus ; il attend ensuite, comme devant un terminal qui ne suit pas.
const PAR_FENETRE: usize = 2 * 1024 * 1024;
const FENETRE: Duration = Duration::from_millis(100);

pub(crate) type Ecrit = Arc<Mutex<Tampon>>;

/// Ce qu'une commande a écrit depuis la fois d'avant, dans l'ordre.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Tampon {
    pub(crate) octets: Vec<u8>,
    /// Ce qui n'est pas gardé, en octets.
    pub(crate) perdus: usize,
    /// Ce qui suit, pour un programme seulement.
    pub(crate) fin: Vec<u8>,
    /// Suivie comme un programme : le début de la fenêtre, et ce qui y a été lu.
    suivi: Option<(Instant, usize)>,
}

impl Tampon {
    /// Garde `lus` ; le temps à attendre avant de lire la suite, s'il en faut un.
    fn ajouter(&mut self, lus: &[u8]) -> Option<Duration> {
        let Some((debut, dans_la_fenetre)) = &mut self.suivi else {
            if self.octets.len() + lus.len() > MAX_GARDE {
                self.perdus += lus.len();
            } else {
                self.octets.extend_from_slice(lus);
            }
            return None;
        };
        if self.perdus == 0 && self.fin.is_empty() && self.octets.len() + lus.len() <= EN_ATTENTE {
            self.octets.extend_from_slice(lus);
        } else {
            self.fin.extend_from_slice(lus);
        }
        if self.fin.len() > 2 * EN_ATTENTE {
            let trop = self.fin.len() - EN_ATTENTE;
            // Entre deux caractères : le premier gardé est entier.
            let trop = trop
                + self.fin[trop..]
                    .iter()
                    .take(3)
                    .take_while(|octet| **octet & 0b1100_0000 == 0b1000_0000)
                    .count();
            self.fin.drain(..trop);
            self.perdus += trop;
        }
        if debut.elapsed() >= FENETRE {
            (*debut, *dans_la_fenetre) = (Instant::now(), 0);
        }
        *dans_la_fenetre += lus.len();
        (*dans_la_fenetre >= PAR_FENETRE).then(|| FENETRE.saturating_sub(debut.elapsed()))
    }

    /// La commande devient un programme : ce qu'elle a déjà écrit reste à prendre.
    pub(crate) fn suivre(&mut self) {
        self.suivi = Some((Instant::now(), 0));
    }

    /// Prend ce qui a été écrit depuis la fois d'avant.
    pub(crate) fn prendre(&mut self) -> Tampon {
        let suivi = self.suivi;
        std::mem::replace(
            self,
            Tampon {
                suivi,
                ..Tampon::default()
            },
        )
    }

    pub(crate) fn est_vide(&self) -> bool {
        self.octets.is_empty() && self.perdus == 0 && self.fin.is_empty()
    }
}

/// Lit `flux` jusqu'à sa fin.
pub(super) async fn lire(flux: Option<impl AsyncRead + Unpin>, ecrit: Ecrit) {
    let Some(mut flux) = flux else {
        return;
    };
    let mut morceau = [0u8; 8192];
    // Un caractère coupé entre deux lectures attend sa suite : l'autre flux écrirait au milieu.
    let mut lus = Vec::new();
    loop {
        let n = flux.read(&mut morceau).await.unwrap_or(0);
        lus.extend_from_slice(&morceau[..n]);
        let pris = if n == 0 { lus.len() } else { sortie::entiers(&lus) };
        let repos = ecrit.lock().await.ajouter(&lus[..pris]);
        lus.drain(..pris);
        if n == 0 {
            break;
        }
        if let Some(repos) = repos {
            tokio::time::sleep(repos).await;
        }
    }
}

#[cfg(test)]
mod essais {
    use tokio::io::AsyncWriteExt as _;

    use super::*;

    #[tokio::test]
    async fn un_caractere_coupe_entre_deux_lectures_reste_entier_quand_l_autre_flux_ecrit() {
        let ecrit: Ecrit = Arc::default();
        let (mut sortie, lue) = tokio::io::duplex(64);
        let lecteur = tokio::spawn(lire(Some(lue), ecrit.clone()));
        sortie.write_all(b"caf\xc3").await.unwrap();
        while ecrit.lock().await.octets.is_empty() {
            tokio::task::yield_now().await;
        }
        lire(Some(&b" erreur "[..]), ecrit.clone()).await;
        sortie.write_all(b"\xa9 fin\xc3").await.unwrap();
        drop(sortie);
        lecteur.await.unwrap();
        assert_eq!(ecrit.lock().await.octets, b"caf erreur \xc3\xa9 fin\xc3");
    }

    #[test]
    fn un_programme_bavard_garde_son_debut_et_sa_fin_et_attend() {
        let mut tampon = Tampon::default();
        tampon.ajouter(b"debut ");
        tampon.suivre();
        let texte = "é".repeat(4096);
        let mut repos = None;
        for _ in 0..1000 {
            repos = repos.or(tampon.ajouter(texte.as_bytes()));
            assert!(tampon.octets.len() <= EN_ATTENTE && tampon.fin.len() <= 2 * EN_ATTENTE);
        }
        tampon.ajouter(b" fini");
        assert!(repos.is_some_and(|repos| repos <= FENETRE));
        let pris = tampon.prendre();
        assert_eq!(pris.octets.len() + pris.perdus + pris.fin.len(), 6 + 1000 * 8192 + 5);
        assert!(pris.octets.starts_with(b"debut ") && pris.fin.ends_with(b" fini"));
        assert!(pris.fin.len() >= EN_ATTENTE && std::str::from_utf8(&pris.fin).is_ok());
        assert!(tampon.est_vide());
        tampon.ajouter(b"suite");
        assert_eq!(tampon.prendre().octets, b"suite");
    }
}
