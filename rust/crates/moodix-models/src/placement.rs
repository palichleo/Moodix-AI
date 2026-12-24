//! Où mettre les poids d'un LLM : sur la carte, en mémoire vive, ou laissés au choix de llama.cpp. La forme de la
//! réponse est celle que l'ancien code donnait (`{ args, said, notice, expected, gpuLayers, whole, fit }`), lue par le
//! lancement du moteur (étape 4) et par la page.

use serde_json::{Map, Value, json};

use crate::besoin::Mesures;
use crate::moe::TypeContexte;

pub const MIO: f64 = 1024.0 * 1024.0;
pub const GIO: f64 = 1024.0 * 1024.0 * 1024.0;

/// La marge que Moodix laisse sur une carte d'une taille donnée : 512 Mio, ou 5 % d'une grande carte.
pub fn marge_de_carte(totale: f64) -> f64 {
    (512.0 * MIO).max(totale / 20.0)
}

/// La mémoire d'une carte ou de l'ordinateur, en octets : toute, et ce qui est libre.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Memoire {
    pub totale: f64,
    pub libre: f64,
}

/// La part des experts qu'une carte prend en mémoire vive réservée sans que le modèle soit dit lent. Mesuré le 23/12 : 90
/// mots par seconde à 48 %, 122 à 12 %.
const HORS_SANS_SE_SENTIR: f64 = 0.5;

/// Ce que le llama.cpp d'un lancement sait faire des experts gardés en mémoire vive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Savoir {
    /// Garder les plus demandés sur la carte (`--moe-cache-mib`).
    pub cache: bool,
    /// Les copier dans une mémoire vive réservée, où une carte CUDA les prend elle-même (`--load-mode none`).
    pub reserve: bool,
    /// Ouvrir un modèle sans en garder une copie en mémoire vive (`--load-mode none`, sur toute carte ; `leger`).
    pub allege: bool,
}

impl Default for Savoir {
    /// Un moteur qui ne dit rien de lui.
    fn default() -> Self {
        Savoir {
            cache: true,
            reserve: false,
            allege: false,
        }
    }
}

/// Ce que le placement sait de la machine et de la demande.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Materiel {
    /// La carte que le modèle prend ; rien quand elle n'est pas connue.
    pub carte: Option<Memoire>,
    /// La mémoire vive ; rien : sans limite connue.
    pub ram: Option<Memoire>,
    pub contexte: u32,
    /// Les octets du projecteur de vision (0 : aucun).
    pub projecteur: f64,
    /// Les couches demandées sur la carte (0 : le processeur seul).
    pub couches_gpu: i64,
    /// 0, puis 1 et 2 après un lancement qui a manqué de mémoire.
    pub essai: u32,
    pub savoir: Savoir,
    /// Ce que son moteur a compté.
    pub mesures: Mesures,
    /// Avec quoi garder la conversation, choisi par l'utilisateur ; rien : ce qui tient le mieux.
    pub conversation: Option<TypeContexte>,
}

/// Ce qu'un modèle prend encore une fois la place de ses poids réservée : la conversation, les tampons de calcul, le cache
/// d'experts et le projecteur, que llama.cpp ne demande qu'après avoir lu le fichier. En octets.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Suite {
    /// Sur chaque carte, dans l'ordre où llama.cpp les voit.
    pub cartes: Vec<f64>,
    /// En mémoire vive : la conversation, quand elle y est.
    pub vive: f64,
    /// Les poids à lire avant.
    pub a_lire: f64,
}

impl Suite {
    /// Avec `octets` de plus sur la première carte.
    pub(crate) fn et(mut self, octets: f64) -> Self {
        if let Some(premiere) = self.cartes.first_mut() {
            *premiere += octets;
        }
        self
    }
}

/// Combien des premières de ces cartes (la plus libre d'abord) tiennent `octets` de plus que leurs `marges` : après
/// elles, une carte prise par d'autres programmes ne servirait à rien. Une au moins.
pub(crate) fn utiles(cartes: &[Memoire], marges: f64, octets: f64) -> usize {
    let tient = |carte: &Memoire| carte.libre - marge_de_carte(carte.totale) * marges > octets;
    let derniere = cartes.iter().rposition(tient).unwrap_or(0);
    (derniere + 1).min(cartes.len())
}

/// Le placement d'un modèle.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Placement {
    /// Les arguments de llama-server.
    pub args: Vec<String>,
    /// Ce qui est dit dans le journal du moteur.
    pub dit: String,
    /// Ce que l'utilisateur apprend quand le modèle sera lent ici.
    pub avis: Option<String>,
    /// Les octets qu'il devrait prendre sur la carte (la progression du chargement).
    pub attendu: Option<f64>,
    /// La conversation est gardée en mémoire vive, faute de place sur la carte.
    pub conversation_en_vive: bool,
    /// Ce qu'il prendra une fois ses poids lus ; rien : personne ne le sait d'avance.
    pub suite: Option<Suite>,
    /// Plus aucune couche sur la carte.
    pub couches_gpu: Option<i64>,
    /// Il ne prend que tant des cartes données, les premières ; les autres ne doivent rien recevoir. Rien : toutes.
    pub cartes: Option<usize>,
    /// Tout le modèle sur la carte.
    pub entier: bool,
    /// Ce qu'il prend alors sur chacune de ses cartes, tout compris ; vide : il n'est pas entier, ou personne ne l'a compté.
    pub prises: Vec<f64>,
    /// La part des experts qui n'est pas sur la carte, quand la carte les prend elle-même dans une mémoire réservée.
    pub hors: Option<f64>,
    /// Laissé au placement de llama.cpp lui-même (une carte que personne n'a mesurée).
    pub ajuste: bool,
}

/// Un nombre comme JavaScript l'écrit en JSON : un entier sans « .0 ».
pub fn nombre(valeur: f64) -> Value {
    if valeur.fract() == 0.0 && valeur.abs() < 9_007_199_254_740_992.0 {
        json!(valeur as i64)
    } else {
        json!(valeur)
    }
}

impl Placement {
    pub fn vide() -> Self {
        Placement::default()
    }

    /// La part de ses experts en mémoire vive, prise par la carte elle-même ; 0 : tout y est. Rien : il va autrement.
    pub fn dehors(&self) -> Option<f64> {
        if self.couches_gpu == Some(0) {
            None
        } else if self.entier {
            Some(0.0)
        } else {
            self.hors
        }
    }

    /// Ce que la place qui manque lui coûte : 0 et 1, rien qui se sente ; 2, une bonne part du modèle hors de la carte ; 3, sa
    /// conversation en mémoire vive, ou la mémoire vive qui manque aussi ; 4, le processeur seul.
    fn lenteur(&self) -> u8 {
        let dit = self.avis.as_deref().is_some_and(|avis| !avis.is_empty());
        if self.couches_gpu == Some(0) {
            4
        } else if self.conversation_en_vive || dit {
            3
        } else if self.entier {
            0
        } else if self.hors.is_some_and(|hors| hors <= HORS_SANS_SE_SENTIR) {
            1
        } else {
            2
        }
    }

    /// Ce modèle sera-t-il lent là où il est, et nettement moins placé comme `autre` ?
    pub fn souffre(&self, autre: &Placement) -> bool {
        self.lenteur() > 1 && autre.lenteur() < self.lenteur()
    }

    /// La forme JSON de l'ancien code, ses clés dans le même ordre.
    pub fn en_json(&self) -> Value {
        let mut objet = Map::new();
        objet.insert("args".into(), json!(self.args));
        objet.insert("said".into(), json!(self.dit));
        if let Some(avis) = &self.avis {
            objet.insert("notice".into(), json!(avis));
        }
        if let Some(attendu) = self.attendu {
            objet.insert("expected".into(), nombre(attendu));
        }
        if let Some(couches) = self.couches_gpu {
            objet.insert("gpuLayers".into(), json!(couches));
        }
        if self.entier {
            objet.insert("whole".into(), json!(true));
        }
        if self.ajuste {
            objet.insert("fit".into(), json!(true));
        }
        Value::Object(objet)
    }
}

/// Un entier écrit à la française, ses milliers séparés par une espace fine insécable (`toLocaleString('fr-FR')`).
pub fn milliers(valeur: f64) -> String {
    let entier = valeur.round();
    let signe = if entier < 0.0 { "-" } else { "" };
    let chiffres = format!("{:.0}", entier.abs());
    let mut groupes = Vec::new();
    let mut reste = chiffres.as_str();
    while reste.len() > 3 {
        let (debut, fin) = reste.split_at(reste.len() - 3);
        groupes.push(fin);
        reste = debut;
    }
    groupes.push(reste);
    groupes.reverse();
    format!("{signe}{}", groupes.join("\u{202F}"))
}

/// `Math.round` de JavaScript : la moitié va vers le haut.
pub fn arrondi(valeur: f64) -> f64 {
    (valeur + 0.5).floor()
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_nombres_s_ecrivent_comme_en_javascript() {
        assert_eq!(milliers(5000.0), "5\u{202F}000");
        assert_eq!(milliers(32768.0), "32\u{202F}768");
        assert_eq!(milliers(999.0), "999");
        assert_eq!(nombre(3.0).to_string(), "3");
        assert_eq!(nombre(0.5).to_string(), "0.5");
        assert_eq!(arrondi(2.5), 3.0);
    }

    #[test]
    fn la_forme_json_garde_l_ordre_des_cles() {
        let placement = Placement {
            args: vec!["--lazy-mode".into(), "on".into()],
            dit: "x".into(),
            avis: Some(String::new()),
            attendu: Some(12.0),
            entier: true,
            ..Placement::default()
        };
        assert_eq!(
            placement.en_json().to_string(),
            r#"{"args":["--lazy-mode","on"],"said":"x","notice":"","expected":12,"whole":true}"#
        );
    }
}
