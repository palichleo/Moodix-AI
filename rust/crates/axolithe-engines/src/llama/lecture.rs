//! Comment lire le fichier d'un modèle ouvert sans copie en mémoire vive (`axolithe_models::leger`) : par le cache du système
//! (`--load-mode none`), ou directement du disque (`dio`). Aucune des deux n'est la plus rapide partout. Mesuré le 24/12 sur
//! un disque de 7 Go/s : Qwen4 prend 8,1 s par le cache et 5,2 s directement ; un modèle de 4 Go encore dans le cache, 1,4 s,
//! et 1,7 s directement. Un disque lent, lui, n'a que le cache pour rouvrir vite.
//!
//! Axolithe part donc du cache. Une fois deux ouvertures connues, la lecture directe est essayée une fois, pendant l'usage
//! ordinaire ; elle reste si elle y gagne nettement, et tant qu'elle y gagne. Rien n'en est dit. Ici, le calcul seul ; ce qui
//! le nourrit est dans `mod.rs`.

use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

/// Les ouvertures par le cache avant l'essai : la première a lu le disque, l'autre a pu trouver le modèle encore là.
const CONNUES: usize = 2;
/// La part du temps du cache que la lecture directe prend au plus pour rester. Sur un disque lent, les deux façons attendent
/// le disque autant l'une que l'autre : elle n'y arrive pas.
const GAIN: f64 = 0.8;

/// Comment une ouverture lit le fichier de son modèle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Facon {
    Cache,
    /// `a_battre` : les secondes que le cache prenait au mieux.
    Directe {
        a_battre: f64,
    },
}

/// Ce que les ouvertures d'un modèle ont montré avec ce moteur ; un autre moteur repart de rien.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Lectures {
    /// Les secondes de ses dernières ouvertures par le cache.
    cache: Vec<f64>,
    /// La lecture directe a battu ce temps : elle reste.
    #[serde(skip_serializing_if = "Option::is_none")]
    battu: Option<f64>,
    /// Elle n'y a pas gagné assez, ou n'a pas abouti : le cache reste.
    ecartee: bool,
}

impl Lectures {
    pub fn vides(&self) -> bool {
        *self == Lectures::default()
    }

    /// Comment lire ce modèle à cette ouverture. L'essai oublie les temps du cache : interrompu, il attend deux autres ouvertures.
    pub fn ouvrir(&mut self) -> Facon {
        if let Some(a_battre) = self.battu {
            Facon::Directe { a_battre }
        } else if !self.ecartee && self.cache.len() >= CONNUES {
            let a_battre = self.cache.drain(..).fold(f64::INFINITY, f64::min);
            Facon::Directe { a_battre }
        } else {
            Facon::Cache
        }
    }

    /// Cette ouverture a lu ses poids en tant de secondes.
    pub fn finir(&mut self, facon: Facon, secondes: f64) {
        match facon {
            Facon::Cache => {
                self.cache.push(secondes);
                let trop = self.cache.len().saturating_sub(CONNUES);
                self.cache.drain(..trop);
            }
            Facon::Directe { a_battre } if self.battu.is_some() => {
                // Elle n'y gagne plus rien : tout se mesure de nouveau.
                if secondes > a_battre {
                    self.battu = None;
                }
            }
            Facon::Directe { a_battre } => {
                self.battu = (secondes <= GAIN * a_battre).then_some(a_battre);
                self.ecartee = self.battu.is_none();
            }
        }
    }

    /// La lecture directe n'a pas abouti.
    pub fn ecarter(&mut self) {
        *self = Lectures {
            ecartee: true,
            ..Lectures::default()
        };
    }
}

/// Les secondes que le moteur a mises à lire ses poids, quand cette ligne le dit : « 0.05.348.783 I cmn init: llama threadpool
/// init, n_threads = 14 ». Il l'écrit avant d'ouvrir le projecteur, qui prend de 0,7 à 11 s d'une ouverture à l'autre, des
/// deux façons. Un moteur qui ne l'écrit pas n'est jamais comparé : son modèle s'ouvre par le cache.
pub fn poids_lus(ligne: &str) -> Option<f64> {
    static LUS: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"^(\d+)\.(\d\d)\.(\d{3})\.\d{3} .*threadpool init").ok());
    let dit = LUS.as_ref()?.captures(ligne)?;
    let nombre = |rang| dit.get(rang)?.as_str().parse::<f64>().ok();
    Some(nombre(1)? * 60.0 + nombre(2)? + nombre(3)? / 1000.0)
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Un modèle sur un ordinateur : ses secondes depuis le disque, encore dans le cache, et lues directement.
    #[derive(Clone, Copy)]
    struct Modele {
        froid: f64,
        chaud: f64,
        direct: f64,
    }

    /// Qwen4 sur un disque de 7 Go/s (mesuré le 24/12) : trop gros pour rester dans le cache.
    const RAPIDE: Modele = Modele {
        froid: 8.1,
        chaud: 8.1,
        direct: 5.3,
    };
    /// Le même sur un disque dur.
    const LENT: Modele = Modele {
        froid: 150.0,
        chaud: 5.0,
        direct: 148.0,
    };

    /// Ses ouvertures, l'une après l'autre : `C` par le cache, `D` directe. `encore` : est-il dans le cache à celle-ci ?
    fn vivre(lectures: &mut Lectures, modele: Modele, encore: impl Fn(usize) -> bool, fois: usize) -> String {
        let faites = (0..fois).map(|rang| {
            let facon = lectures.ouvrir();
            let (lettre, secondes) = match facon {
                Facon::Cache if encore(rang) => ('C', modele.chaud),
                Facon::Cache => ('C', modele.froid),
                Facon::Directe { .. } => ('D', modele.direct),
            };
            lectures.finir(facon, secondes);
            lettre
        });
        faites.collect()
    }

    fn depuis_rien(modele: Modele, encore: impl Fn(usize) -> bool) -> String {
        vivre(&mut Lectures::default(), modele, encore, 9)
    }

    #[test]
    fn la_plus_rapide_des_deux_reste() {
        assert_eq!(depuis_rien(RAPIDE, |_| false), "CCDDDDDDD");
        // Un disque lent garde le cache, que le modèle y soit encore à la deuxième ouverture, ou qu'une création l'en ait chassé.
        assert_eq!(depuis_rien(LENT, |rang| rang > 0), "CCDCCCCCC");
        assert_eq!(depuis_rien(LENT, |_| false), "CCDCCCCCC");
        // Un petit modèle encore dans le cache s'y rouvre plus vite, même avec un disque rapide.
        let petit = Modele {
            froid: 2.1,
            chaud: 1.4,
            direct: 1.7,
        };
        assert_eq!(depuis_rien(petit, |rang| rang > 0), "CCDCCCCCC");
    }

    #[test]
    fn la_lecture_directe_qui_n_y_gagne_plus_est_remise_en_cause() {
        let mut lectures = Lectures::default();
        assert_eq!(vivre(&mut lectures, RAPIDE, |_| false, 4), "CCDD");
        // Moins rapide, elle l'est toujours plus que le cache ne l'était.
        let ralentie = Modele { direct: 7.9, ..RAPIDE };
        assert_eq!(vivre(&mut lectures, ralentie, |_| false, 3), "DDD");
        // Le même fichier, passé sur un disque lent : une ouverture le montre, tout se mesure de nouveau, et le cache reste.
        assert_eq!(vivre(&mut lectures, LENT, |rang| rang > 1, 8), "DCCDCCCC");
    }

    #[test]
    fn un_essai_interrompu_attend_et_un_essai_rate_ne_revient_pas() {
        let mut lectures = Lectures::default();
        assert_eq!(vivre(&mut lectures, RAPIDE, |_| false, 2), "CC");
        // Le modèle est arrêté pendant l'essai : rien n'en revient.
        assert_eq!(lectures.ouvrir(), Facon::Directe { a_battre: 8.1 });
        assert_eq!(vivre(&mut lectures, RAPIDE, |_| false, 4), "CCDD");
        lectures.ecarter();
        assert_eq!(vivre(&mut lectures, RAPIDE, |_| false, 5), "CCCCC");
    }

    #[test]
    fn la_ligne_du_moteur_dit_ses_poids_lus() {
        for (ligne, lus) in [
            (
                "0.05.348.783 I cmn          init: llama threadpool init, n_threads = 14",
                Some(5.348),
            ),
            (
                "2.07.040.001 I cmn          init: llama threadpool init, n_threads = 6",
                Some(127.04),
            ),
            (
                "0.06.068.312 I srv    load_model: loaded multimodal model, 'mmproj.gguf'",
                None,
            ),
            ("init: llama threadpool init, n_threads = 14", None),
        ] {
            assert_eq!(poids_lus(ligne), lus, "{ligne}");
        }
    }
}
