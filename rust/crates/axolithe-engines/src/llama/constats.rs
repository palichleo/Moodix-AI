//! Ce que chaque lancement a montré, gardé d'une fois à l'autre (`moteur-constats.json`, dans les données) : ses
//! dernières réponses, ce que la tête MTP a deviné juste, et la place à laisser en plus sur une carte qui a débordé. Un
//! lancement est reconnu à son modèle, son moteur, ses cartes et ses réglages : en changer un repart de rien. Le temps de ses
//! ouvertures (`lecture.rs`) ne tient qu'au modèle et au moteur : il est gardé sous leur clé à eux.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use super::garde::Garde;
use super::lecture::{Facon, Lectures};
use super::places::EnCours;

/// Les réponses gardées : les plus vieilles s'effacent.
const GARDEES: usize = 40;
/// Une réponse plus courte ne dit rien d'une vitesse.
const JETONS_UTILES: f64 = 32.0;
/// Une lecture plus courte ne dit rien de sa vitesse.
const LUS_UTILES: f64 = 512.0;
/// La place laissée en plus, au plus, en marges de carte (`placement::marge_de_carte`).
const CRANS: u32 = 6;
/// Assez de refus pour ne plus essayer. La mémoire peut manquer une fois à cause d'un autre programme.
pub const REFUSE: u32 = 2;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Constat {
    /// Le modèle et le moteur qui l'a ouvert.
    pub modele: String,
    pub moteur: String,
    /// Ses dernières réponses, la plus récente à la fin : jetons lus, secondes, jetons écrits, secondes.
    pub reponses: Vec<[f64; 4]>,
    /// Les lancements dont une réponse a été gardée.
    pub lancements: u32,
    /// Les jetons devinés d'avance, et ceux qui étaient justes.
    pub proposes: u64,
    pub acceptes: u64,
    /// Les marges de carte à laisser libres en plus : elle a débordé tant de fois de suite.
    pub crans: u32,
    /// Les essais des mots devinés, ou de plusieurs places, arrêtés en route : le moteur les refuse ou tombe (`REFUSE`), ou
    /// la mémoire manque (un).
    pub refus: u32,
    /// Le temps de ses ouvertures, selon la façon de lire son fichier.
    #[serde(skip_serializing_if = "Lectures::vides")]
    pub lectures: Lectures,
}

/// Le lancement en cours, tel que les constats le suivent.
#[derive(Debug, Default)]
pub struct Suivi {
    pub cle: String,
    /// Sa carte est pleine : ses vitesses ne sont pas celles de ce réglage.
    pub deborde: bool,
    /// Il s'est ouvert sans une des cartes de ce réglage, prise par un autre programme : pareil.
    pub sans_une_carte: bool,
    /// Les réponses qu'il écrit : ensemble, elles ne disent pas sa vitesse.
    pub en_cours: EnCours,
    /// Ce que la réponse en cours a lu : jetons, secondes.
    lu: (f64, f64),
    /// Les jetons par seconde qu'il a lus au mieux depuis ce lancement, même quand la réponse, trop courte, ne compte pas.
    pub lecture: Option<f64>,
    compte: bool,
}

impl Suivi {
    pub fn new(cle: String) -> Self {
        Suivi {
            cle,
            ..Suivi::default()
        }
    }

    /// Ce qu'il y a à garder de cette mesure ; rien : la réponse n'est pas finie, ou ne dit rien de ce réglage.
    pub fn noter(&mut self, mesure: Mesure) -> Option<Note> {
        if let Mesure::Lus { jetons, par_s } = mesure
            && jetons >= LUS_UTILES
            && par_s > 0.0
        {
            self.lecture = Some(self.lecture.map_or(par_s, |vue| vue.max(par_s)));
        }
        if self.deborde || self.sans_une_carte {
            return None;
        }
        match mesure {
            Mesure::Lus { jetons, par_s } => {
                self.lu = if par_s > 0.0 {
                    (jetons, jetons / par_s)
                } else {
                    (0.0, 0.0)
                };
                None
            }
            Mesure::Ecrits { jetons, par_s } => {
                let (lus, lecture) = std::mem::take(&mut self.lu);
                (jetons >= JETONS_UTILES && par_s > 0.0).then(|| Note::Reponse {
                    premiere: !std::mem::replace(&mut self.compte, true),
                    passage: [lus, lecture, jetons, jetons / par_s],
                })
            }
            Mesure::Devines { acceptes, proposes } => Some(Note::Devines { acceptes, proposes }),
        }
    }
}

/// Ce qu'un lancement vient de montrer.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Note {
    /// Une réponse finie, telle que `Constat::reponses` la garde ; `premiere` : celle de ce lancement.
    Reponse {
        premiere: bool,
        passage: [f64; 4],
    },
    Devines {
        acceptes: u64,
        proposes: u64,
    },
}

/// Une mesure que llama-server écrit dans son journal à la fin de chaque réponse.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Mesure {
    Lus { jetons: f64, par_s: f64 },
    Ecrits { jetons: f64, par_s: f64 },
    Devines { acceptes: u64, proposes: u64 },
}

/// La mesure que dit cette ligne : « prompt eval time = 247.97 ms / 49 tokens ( 5.06 ms per token, 197.60 tokens per
/// second) », « eval time = … », « draft acceptance = 0.68 ( 162 accepted / 237 generated) ».
pub fn mesure(ligne: &str) -> Option<Mesure> {
    static VITESSE: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(r"(prompt )?eval time =\s*[\d.]+ ms /\s*(\d+) (?:tokens|runs)\s*\(.*?([\d.]+) tokens per second")
            .ok()
    });
    static DEVINES: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(r"draft acceptance(?: rate)? =\s*[\d.]+ \(\s*(\d+) accepted /\s*(\d+) generated").ok()
    });
    if let Some(lu) = VITESSE.as_ref()?.captures(ligne) {
        let jetons = lu.get(2)?.as_str().parse().ok()?;
        let par_s = lu.get(3)?.as_str().parse().ok()?;
        return Some(if lu.get(1).is_some() {
            Mesure::Lus { jetons, par_s }
        } else {
            Mesure::Ecrits { jetons, par_s }
        });
    }
    let lu = DEVINES.as_ref()?.captures(ligne)?;
    Some(Mesure::Devines {
        acceptes: lu.get(1)?.as_str().parse().ok()?,
        proposes: lu.get(2)?.as_str().parse().ok()?,
    })
}

/// Les constats de cet Axolithe.
pub type Constats = Garde<Constat>;

impl Constats {
    /// Ce moteur a ouvert ce modèle.
    pub fn ouvert(&self, cle: &str, modele: &str, moteur: &str) {
        self.changer(cle, |constat| {
            constat.modele = modele.to_string();
            constat.moteur = moteur.to_string();
        });
    }

    /// Les moteurs dont un modèle encore là se sert : pour chacun, le dernier qui l'a ouvert.
    pub fn moteurs_utiles(&self) -> Vec<String> {
        let mut derniers: BTreeMap<String, (u64, String)> = BTreeMap::new();
        for (vu, constat) in self.toutes() {
            let dernier = derniers.entry(constat.modele).or_default();
            if !constat.moteur.is_empty() && vu >= dernier.0 {
                *dernier = (vu, constat.moteur);
            }
        }
        derniers
            .into_iter()
            .filter(|(modele, _)| Path::new(modele).is_file())
            .map(|(_, (_, moteur))| moteur)
            .collect()
    }

    /// Garde ce qu'un lancement vient de montrer.
    pub fn garder(&self, cle: &str, note: Note) {
        self.changer(cle, |constat| match note {
            Note::Reponse { premiere, passage } => {
                constat.lancements += u32::from(premiere);
                constat.reponses.push(passage);
                let trop = constat.reponses.len().saturating_sub(GARDEES);
                constat.reponses.drain(..trop);
            }
            Note::Devines { acceptes, proposes } => {
                constat.acceptes += acceptes;
                constat.proposes += proposes;
            }
        });
    }

    /// Ce modèle s'est arrêté tout seul en devinant les mots suivants, ou avec plusieurs places, faute de mémoire ou non.
    pub fn refuser(&self, cle: &str, memoire: bool) {
        self.changer(cle, |constat| constat.refus += if memoire { 1 } else { REFUSE });
    }

    /// Comment lire le fichier de ce modèle à cette ouverture (`Lectures::ouvrir`).
    pub fn facon_de_lire(&self, cle: &str) -> Facon {
        let mut facon = Facon::Cache;
        self.changer(cle, |constat| facon = constat.lectures.ouvrir());
        facon
    }

    /// Son fichier est lu de cette façon, en tant de secondes.
    pub fn fichier_lu(&self, cle: &str, facon: Facon, secondes: f64) {
        self.changer(cle, |constat| constat.lectures.finir(facon, secondes));
    }

    /// La lecture directe de son fichier n'a pas abouti.
    pub fn lecture_ratee(&self, cle: &str) {
        self.changer(cle, |constat| constat.lectures.ecarter());
    }

    /// Le modèle est prêt : sa carte a débordé, et il faudra lui laisser une marge de plus ; ou elle a de la place à
    /// revendre (`a_l_aise`), et une marge lui est rendue.
    pub fn carte(&self, cle: &str, deborde: bool, a_l_aise: bool) {
        self.changer(cle, |constat| {
            if deborde {
                constat.crans = (constat.crans + 1).min(CRANS);
            } else if a_l_aise {
                constat.crans = constat.crans.saturating_sub(1);
            }
        });
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_lignes_de_llama_server_se_lisent() {
        for (ligne, attendue) in [
            (
                "slot print_timing: id  0 | task 0 | prompt eval time =     247.97 ms /    49 tokens (    5.06 ms per \
                 token,   197.60 tokens per second)",
                Some(Mesure::Lus {
                    jetons: 49.0,
                    par_s: 197.6,
                }),
            ),
            (
                "slot print_timing: id  0 | task 0 |        eval time =    4165.93 ms /   400 tokens (   10.44 ms per \
                 token,    95.78 tokens per second)",
                Some(Mesure::Ecrits {
                    jetons: 400.0,
                    par_s: 95.78,
                }),
            ),
            (
                "slot print_timing: id  0 | task 0 | draft acceptance = 0.68354 (  162 accepted /   237 generated), \
                 mean len =  1.68",
                Some(Mesure::Devines {
                    acceptes: 162,
                    proposes: 237,
                }),
            ),
            ("       total time =    4413.90 ms /   449 tokens", None),
            ("srv  update_slots: all slots are idle", None),
        ] {
            assert_eq!(mesure(ligne), attendue, "{ligne}");
        }
    }

    #[test]
    fn les_constats_se_gardent_d_un_lancement_a_l_autre() {
        let dossier = tempfile::tempdir().unwrap();
        let fichier = dossier.path().join("moteur-constats.json");
        let constats = Constats::new(Some(fichier.clone()));
        // Deux lancements : une réponse trop courte ne compte pas, ce qu'elle a lu non plus.
        for par_s in [80.0, 100.0] {
            let mut suivi = Suivi::new("a".into());
            for mesure in [
                Mesure::Lus {
                    jetons: 9000.0,
                    par_s: 1.0,
                },
                Mesure::Ecrits { jetons: 5.0, par_s },
                Mesure::Lus {
                    jetons: 1000.0,
                    par_s: 2000.0,
                },
                Mesure::Ecrits { jetons: 400.0, par_s },
                Mesure::Ecrits { jetons: 200.0, par_s },
                Mesure::Devines {
                    acceptes: 6,
                    proposes: 8,
                },
            ] {
                if let Some(note) = suivi.noter(mesure) {
                    constats.garder("a", note);
                }
            }
            for (deborde, sans_une_carte) in [(true, false), (false, true)] {
                (suivi.deborde, suivi.sans_une_carte) = (deborde, sans_une_carte);
                assert_eq!(suivi.noter(Mesure::Ecrits { jetons: 400.0, par_s }), None);
            }
            // La lecture d'avant une réponse trop courte dit quand même sa vitesse.
            assert_eq!(suivi.lecture, Some(2000.0));
        }
        constats.carte("a", true, false);
        constats.carte("a", true, false);
        let relu = Constats::new(Some(fichier.clone())).lire("a");
        assert_eq!(
            relu.reponses,
            [
                [1000.0, 0.5, 400.0, 5.0],
                [0.0, 0.0, 200.0, 2.5],
                [1000.0, 0.5, 400.0, 4.0],
                [0.0, 0.0, 200.0, 2.0],
            ]
        );
        assert_eq!((relu.lancements, relu.refus), (2, 0));
        assert_eq!((relu.acceptes, relu.proposes, relu.crans), (12, 16, 2));
        constats.refuser("a", true);
        assert_eq!(constats.lire("a").refus, 1);
        constats.refuser("a", false);
        assert!(constats.lire("a").refus >= REFUSE);
        // Les plus vieilles réponses s'effacent.
        for rang in 0..GARDEES + 3 {
            let passage = [0.0, 0.0, 100.0 + rang as f64, 2.0];
            let premiere = rang == 0;
            constats.garder("longue", Note::Reponse { premiere, passage });
        }
        let gardees = constats.lire("longue").reponses;
        assert_eq!((gardees.len(), gardees[0][2]), (GARDEES, 103.0));
        constats.carte("a", false, false);
        assert_eq!(constats.lire("a").crans, 2);
        constats.carte("a", false, true);
        assert_eq!(constats.lire("a").crans, 1);
        assert_eq!(constats.lire("b"), Constat::default());
        // Chaque modèle encore là garde le dernier moteur qui l'a ouvert.
        let modele = dossier.path().join("a.gguf");
        std::fs::write(&modele, b"GGUF").unwrap();
        let modele = modele.to_string_lossy().into_owned();
        constats.ouvert("a", &modele, "b100");
        constats.ouvert("c", &modele, "b200");
        constats.ouvert("d", "parti.gguf", "b50");
        assert_eq!(constats.moteurs_utiles(), ["b200"]);
    }
}
