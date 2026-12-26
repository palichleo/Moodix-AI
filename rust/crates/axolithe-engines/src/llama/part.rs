//! Une carte seule, ou plusieurs ? Un modèle qui déborde un peu d'une carte y va parfois plus vite que réparti sur deux, et
//! laisse l'autre aux créations. Où cela s'arrête dépend de l'ordinateur : Axolithe part d'une règle (`profils::PART_SEULE`),
//! essaie l'autre façon une seule fois pendant l'usage ordinaire, et garde la plus rapide. Rien n'est lancé pour mesurer.
//!
//! Ici, le calcul seul : ce qui est noté, et ce qui en est conclu. Ce qui le nourrit est dans `suffisance.rs`.

use serde::{Deserialize, Serialize};

use super::garde::Garde;

/// Ce qu'il faut de chaque façon avant de conclure : tant de réponses, venues d'au moins tant d'ouvertures.
pub const REPONSES: usize = 12;
const OUVERTURES: u32 = 2;
/// Cent mots, à peu près : une réponse plus courte ne dit rien d'une vitesse.
const ECRITS: f64 = 130.0;
/// Une lecture plus courte se fait presque toute en préparatifs : sa vitesse par mot ne se compare pas.
const LUS: f64 = 512.0;
/// L'essai s'arrête là si l'autre façon prend nettement plus de temps.
const SOUPCON: usize = 4;
const PERTE: f64 = 1.25;
/// Plusieurs cartes prennent celle des créations : il faut y gagner au moins cette part du temps.
const GAIN: f64 = 0.10;
/// Les ouvertures de l'essai, au plus : une carte souvent prise par un autre programme, et il ne finirait jamais.
const ESSAIS: u32 = 12;

/// La façon de donner des cartes au modèle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Voie {
    Une,
    Plusieurs,
}

impl Voie {
    fn autre(self) -> Voie {
        match self {
            Voie::Une => Voie::Plusieurs,
            Voie::Plusieurs => Voie::Une,
        }
    }

    fn mots(self) -> &'static str {
        match self {
            Voie::Une => "une seule carte",
            Voie::Plusieurs => "plusieurs cartes",
        }
    }
}

/// Ce qu'une façon a montré : ses réponses (jetons lus, secondes, jetons écrits, secondes), et ses ouvertures dont une a compté.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Facon {
    reponses: Vec<[f64; 4]>,
    ouvertures: u32,
}

impl Facon {
    fn connue(&self) -> bool {
        self.reponses.len() >= REPONSES && self.ouvertures >= OUVERTURES
    }
}

/// Ce qui est su d'un modèle réglé ainsi sur ces cartes.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Part {
    /// Ce que la règle disait au début : la première façon essayée, et celle qui reste au moindre doute.
    #[serde(skip_serializing_if = "Option::is_none")]
    regle: Option<Voie>,
    une: Facon,
    plusieurs: Facon,
    /// Les ouvertures faites pour essayer l'autre façon.
    essais: u32,
    /// Une fois pour toutes : un autre modèle, moteur, contexte ou d'autres cartes repartent de rien.
    #[serde(skip_serializing_if = "Option::is_none")]
    choix: Option<Voie>,
}

/// Ce que chaque modèle a montré ici, gardé d'un lancement à l'autre.
pub type Parts = Garde<Part>;

impl Part {
    fn de(&self, voie: Voie) -> &Facon {
        match voie {
            Voie::Une => &self.une,
            Voie::Plusieurs => &self.plusieurs,
        }
    }

    /// Comment ouvrir ce modèle ; `regle` : ce que la part des experts hors de la carte en dit.
    pub fn voie(&self, regle: Voie) -> Voie {
        let acquise = self.acquise(regle);
        let essayer = self.choix.is_none() && self.essais < ESSAIS && self.de(acquise).connue();
        if essayer { acquise.autre() } else { acquise }
    }

    /// Sans rien essayer : ce qui a été mesuré, sinon la règle.
    pub fn acquise(&self, regle: Voie) -> Voie {
        self.choix.or(self.regle).unwrap_or(regle)
    }

    /// Cette façon n'est-elle là que pour être essayée ?
    pub fn essaie(&self, regle: Voie, voie: Voie) -> bool {
        self.choix.is_none() && voie != self.regle.unwrap_or(regle)
    }

    /// Le modèle s'ouvre de cette façon pour l'essayer : ce qui est à en dire.
    pub fn ouvrir(&mut self, regle: Voie, voie: Voie) -> Option<String> {
        if !self.essaie(regle, voie) {
            return None;
        }
        self.essais += 1;
        (self.essais == 1).then(|| {
            format!(
                "Essai, pendant l’usage ordinaire : ce modèle sur {}. La plus rapide des deux façons sera gardée.",
                voie.mots()
            )
        })
    }

    /// L'essai ne mène à rien : la règle reste.
    pub fn renoncer(&mut self, regle: Voie) -> String {
        let regle = *self.regle.get_or_insert(regle);
        self.conclure(regle, "l’essai de l’autre façon n’a pas abouti".to_string())
    }

    fn conclure(&mut self, choix: Voie, pourquoi: String) -> String {
        self.choix = Some(choix);
        format!("Ce modèle reste sur {} : {pourquoi}.", choix.mots())
    }

    /// Une réponse finie, faite de cette façon ; `premiere` : celle de son ouverture. Rend ce qui en est conclu.
    pub fn noter(&mut self, regle: Voie, voie: Voie, premiere: bool, passage: [f64; 4]) -> Option<String> {
        if self.choix.is_some() || !compte(&passage) {
            return None;
        }
        let regle = *self.regle.get_or_insert(regle);
        let facon = match voie {
            Voie::Une => &mut self.une,
            Voie::Plusieurs => &mut self.plusieurs,
        };
        facon.ouvertures += u32::from(premiere);
        facon.reponses.push(passage);
        // Les plus vieilles s'effacent : la première façon peut servir longtemps sur une seule ouverture.
        let trop = facon.reponses.len().saturating_sub(2 * REPONSES);
        facon.reponses.drain(..trop);
        let (premiere, autre) = (self.de(regle), self.de(regle.autre()));
        if !premiere.connue() {
            return None;
        }
        let rapport = rapport(&premiere.reponses, &autre.reponses)?;
        if !autre.connue() {
            let nettement = autre.reponses.len() >= SOUPCON && rapport >= PERTE;
            return nettement
                .then(|| self.conclure(regle, format!("l’autre façon prend {} de temps", de_plus(rapport))));
        }
        // Le temps de plusieurs cartes, sur celui d'une seule.
        let (choix, temps) = match regle {
            Voie::Une => (rapport, rapport),
            Voie::Plusieurs => (1.0 / rapport, 1.0 / rapport),
        };
        let choix = if choix <= 1.0 - GAIN {
            Voie::Plusieurs
        } else {
            Voie::Une
        };
        Some(self.conclure(
            choix,
            format!(
                "mesuré ici, plusieurs cartes prennent {} de temps qu’une",
                de_plus(temps)
            ),
        ))
    }
}

/// Cette réponse dit-elle quelque chose d'une vitesse ?
pub fn compte(passage: &[f64; 4]) -> bool {
    passage[2] >= ECRITS && passage[3] > 0.0
}

/// « 12 % de plus », « 8 % de moins ».
fn de_plus(rapport: f64) -> String {
    let part = ((rapport - 1.0) * 100.0).round();
    if part < 0.0 {
        format!("{} % de moins", -part)
    } else {
        format!("{part} % de plus")
    }
}

/// Le temps qu'une réponse ordinaire prend de l'autre façon, sur celui de la première ; rien sans réponse des deux.
fn rapport(premiere: &[[f64; 4]], autre: &[[f64; 4]]) -> Option<f64> {
    let nombre = (premiere.len() + autre.len()) as f64;
    let somme = |rang: usize, garde: fn(&[f64; 4]) -> bool| {
        let toutes = premiere.iter().chain(autre).filter(|reponse| garde(reponse));
        toutes.map(|reponse| reponse[rang]).sum::<f64>() / nombre
    };
    let (ecrits, lus) = (somme(2, |_| true), somme(0, |reponse| reponse[0] >= LUS));
    // Une façon qui n'a rien lu de long ne dit pas comment elle lit : les écritures seules se comparent.
    let lectures = lecture(premiere).zip(lecture(autre));
    let temps = |reponses: &[[f64; 4]], lecture: Option<f64>| {
        Some(ecrits * ecriture(reponses)? + lecture.map_or(0.0, |lecture| lus * lecture))
    };
    let avant = temps(premiere, lectures.map(|(premiere, _)| premiere))?;
    let apres = temps(autre, lectures.map(|(_, autre)| autre))?;
    (avant > 0.0).then_some(apres / avant)
}

/// Les secondes d'un jeton écrit. La réponse la plus lente sur dix ne compte pas : un jeu ou une vidéo occupait la carte.
fn ecriture(reponses: &[[f64; 4]]) -> Option<f64> {
    let mut gardees = reponses.to_vec();
    gardees.sort_by(|une, autre| (une[3] / une[2]).total_cmp(&(autre[3] / autre[2])));
    gardees.truncate(reponses.len() - reponses.len() / 10);
    par_jeton(gardees.iter().map(|reponse| (reponse[2], reponse[3])))
}

/// Les secondes d'un jeton lu, sur ses longues lectures.
fn lecture(reponses: &[[f64; 4]]) -> Option<f64> {
    par_jeton(
        reponses
            .iter()
            .filter(|reponse| reponse[0] >= LUS)
            .map(|reponse| (reponse[0], reponse[1])),
    )
}

fn par_jeton(temps: impl Iterator<Item = (f64, f64)>) -> Option<f64> {
    let (jetons, secondes) = temps.fold((0.0, 0.0), |somme, temps| (somme.0 + temps.0, somme.1 + temps.1));
    (jetons > 0.0).then_some(secondes / jetons)
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Une réponse de 300 jetons à cette vitesse, sans rien de long à lire.
    fn reponse(par_s: f64) -> [f64; 4] {
        [40.0, 0.1, 300.0, 300.0 / par_s]
    }

    /// Une ouverture ordinaire : la façon qu'elle prend, et la dernière chose dite.
    fn ouvrir(part: &mut Part, regle: Voie, reponses: usize, une: f64, plusieurs: f64) -> (Voie, Option<String>) {
        let voie = part.voie(regle);
        let mut dit = part.ouvrir(regle, voie);
        for rang in 0..reponses {
            let vitesse = if voie == Voie::Une { une } else { plusieurs };
            dit = part.noter(regle, voie, rang == 0, reponse(vitesse)).or(dit);
        }
        (voie, dit)
    }

    /// Les façons prises par dix ouvertures de sept réponses, et la dernière chose dite.
    fn suivre(regle: Voie, une: f64, plusieurs: f64) -> (Vec<Voie>, String) {
        let mut part = Part::default();
        let mut dit = String::new();
        let voies = (0..10).map(|_| {
            let (voie, dite) = ouvrir(&mut part, regle, 7, une, plusieurs);
            dit = dite.unwrap_or(std::mem::take(&mut dit));
            voie
        });
        (voies.collect(), dit)
    }

    fn prises(fois: &[(Voie, usize)]) -> Vec<Voie> {
        fois.iter().flat_map(|(voie, fois)| vec![*voie; *fois]).collect()
    }

    #[test]
    fn un_seul_aller_retour_puis_la_plus_rapide() {
        use Voie::{Plusieurs, Une};
        // Deux cartes vont 5 % plus vite : pas assez pour prendre celle des créations.
        let (voies, dit) = suivre(Une, 100.0, 105.0);
        assert_eq!(voies, prises(&[(Une, 2), (Plusieurs, 2), (Une, 6)]));
        assert_eq!(
            dit,
            "Ce modèle reste sur une seule carte : mesuré ici, plusieurs cartes prennent 5 % de moins de temps qu’une."
        );
        // 25 % plus vite : elles restent.
        let (voies, dit) = suivre(Une, 100.0, 125.0);
        assert_eq!(voies, prises(&[(Une, 2), (Plusieurs, 8)]));
        assert!(
            dit.contains("sur plusieurs cartes") && dit.contains("20 % de moins"),
            "{dit}"
        );
        // La règle disait deux cartes : le même compte, dans l'autre sens.
        assert_eq!(suivre(Plusieurs, 100.0, 105.0).0, prises(&[(Plusieurs, 2), (Une, 8)]));
        assert_eq!(
            suivre(Plusieurs, 100.0, 120.0).0,
            prises(&[(Plusieurs, 2), (Une, 2), (Plusieurs, 6)])
        );
    }

    #[test]
    fn un_essai_nettement_mauvais_s_arrete_a_la_quatrieme_reponse() {
        let mut part = Part::default();
        for _ in 0..2 {
            ouvrir(&mut part, Voie::Une, 6, 100.0, 60.0);
        }
        let voie = part.voie(Voie::Une);
        assert!(voie == Voie::Plusieurs && part.essaie(Voie::Une, voie));
        for rang in 0..3 {
            assert_eq!(part.noter(Voie::Une, voie, rang == 0, reponse(60.0)), None);
        }
        let dit = part.noter(Voie::Une, voie, false, reponse(60.0)).unwrap();
        assert_eq!(
            dit,
            "Ce modèle reste sur une seule carte : l’autre façon prend 67 % de plus de temps."
        );
        assert_eq!(part.voie(Voie::Une), Voie::Une);
        // Conclu : plus rien ne s'ajoute, et la règle peut dire autre chose.
        assert_eq!(part.noter(Voie::Une, Voie::Plusieurs, true, reponse(900.0)), None);
        assert_eq!(part.voie(Voie::Plusieurs), Voie::Une);
        // 20 % plus lent : l'essai va au bout.
        let (voies, _) = suivre(Voie::Une, 100.0, 83.0);
        assert_eq!(voies, prises(&[(Voie::Une, 2), (Voie::Plusieurs, 2), (Voie::Une, 6)]));
    }

    #[test]
    fn deux_ouvertures_au_moins_et_des_reponses_assez_longues() {
        let mut part = Part::default();
        ouvrir(&mut part, Voie::Une, 60, 100.0, 100.0);
        assert_eq!(part.voie(Voie::Une), Voie::Une, "une seule ouverture ne suffit pas");
        assert_eq!(part.une.reponses.len(), 2 * REPONSES);
        assert_eq!(part.noter(Voie::Une, Voie::Une, true, [9000.0, 3.0, 129.0, 1.0]), None);
        assert_eq!(
            (part.une.ouvertures, part.voie(Voie::Une)),
            (1, Voie::Une),
            "trop courte"
        );
        ouvrir(&mut part, Voie::Une, 1, 100.0, 100.0);
        assert_eq!(part.voie(Voie::Une), Voie::Plusieurs);
    }

    #[test]
    fn un_essai_qui_n_aboutit_pas_ne_dure_pas_toujours() {
        let mut part = Part::default();
        for _ in 0..2 {
            ouvrir(&mut part, Voie::Une, 6, 100.0, 100.0);
        }
        // Aucune de ses réponses ne compte : sa carte est toujours prise.
        let essais = (0..30).filter(|_| ouvrir(&mut part, Voie::Une, 0, 0.0, 0.0).0 == Voie::Plusieurs);
        assert_eq!(essais.count(), ESSAIS as usize);
        // Une ouverture ratée le finit tout de suite.
        let mut part = Part::default();
        assert!(
            part.renoncer(Voie::Plusieurs)
                .starts_with("Ce modèle reste sur plusieurs cartes")
        );
        assert_eq!(part.voie(Voie::Une), Voie::Plusieurs);
    }

    #[test]
    fn la_lecture_compte_quand_les_deux_ont_lu_long() {
        // Une carte lit 4 000 jetons en 3 s et écrit 300 jetons en 3 s ; deux lisent en 1 s et écrivent pareil.
        let (une, deux) = ([4000.0, 3.0, 300.0, 3.0], [4000.0, 1.0, 300.0, 3.0]);
        assert!((rapport(&[une; 12], &[deux; 12]).unwrap() - 4.0 / 6.0).abs() < 1e-9);
        // L'une n'a lu que des miettes : la lecture ne se compare pas.
        assert_eq!(rapport(&[une; 12], &[[40.0, 0.4, 300.0, 3.0]; 12]), Some(1.0));
        // Une vidéo a ralenti une réponse sur douze : elle ne compte pas.
        let mut ralenties = vec![reponse(100.0); 11];
        ralenties.push(reponse(10.0));
        assert!((rapport(&[reponse(100.0); 12], &ralenties).unwrap() - 1.0).abs() < 1e-9);
        assert_eq!(rapport(&[une; 12], &[]), None);
    }
}
