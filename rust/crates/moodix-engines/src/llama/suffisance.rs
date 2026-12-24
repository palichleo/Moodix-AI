//! Les cartes qui suffisent au modèle de chat réglé, seules ou ensemble (`profils::suffisent`) : c'est là que le choix
//! automatique des cartes le met (`moodix_machine::cartes`). Compté d'après ce que son moteur en a déjà dit, sinon
//! d'après son fichier : rien n'est lancé. Entre une carte seule et plusieurs, ce que cet ordinateur a montré décide
//! (`part.rs`).

use std::path::Path;

use moodix_models::besoin::Mesures;
use moodix_models::moe::TypeContexte;
use moodix_models::placement::{Memoire, Placement, Savoir};
use moodix_models::profils::{self, Dense, Lancement, PART_A_MESURER, PART_SEULE};
use serde_json::{Value, json};

use super::choix::AMesurer;
use super::part::{Part, Voie, compte};
use super::{Lancement as Demande, Moteur};
use crate::reglages::ConfigLlm;

/// Au-delà, seules chaque carte et toutes ensemble sont comptées.
const ENSEMBLES: usize = 5;

/// Ce que le placement d'une ouverture peut avoir d'écart avec celui des cartes vides : au-delà, un autre programme y était, et
/// ses vitesses ne sont pas celles de cette façon.
const ECART: f64 = 0.05;

/// Un modèle dont une part, entre deux bornes, resterait hors d'une carte seule : comment il s'ouvre, et ce qui en est attendu.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct EnVue {
    /// Ce qui le reconnaît dans `Parts`.
    cle: String,
    regle: Voie,
    voie: Voie,
    /// La part de ses experts hors de la carte, seule ou à plusieurs, sans autre programme.
    une: f64,
    plusieurs: f64,
    /// Décidé depuis la dernière ouverture : rien n'en change jusqu'à la suivante.
    decidee: bool,
}

/// L'ouverture en cours, dont les réponses comptent pour cette façon.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Mesuree {
    vue: EnVue,
    voie: Voie,
    /// Une de ses réponses a déjà compté.
    commencee: bool,
    /// Une création tournait quand la réponse en cours a commencé.
    pub creation: bool,
}

/// Le modèle réglé ainsi, tel que `Moteur::en_vue` le connaît.
pub(super) fn reglage(demande: &Demande) -> String {
    let octets = |chemin: &str| std::fs::metadata(chemin).map_or(0, |infos| infos.len());
    json!([
        demande.moteur,
        demande.modele,
        demande.projecteur,
        demande.contexte,
        demande.couches_gpu,
        demande.options,
        octets(&demande.modele),
        octets(&demande.projecteur),
    ])
    .to_string()
}

/// Des cartes qui suffisent ensemble, par leurs identifiants.
pub type Groupes = Vec<Vec<String>>;

/// Les groupes de `cartes` à essayer.
fn ensembles(cartes: &[(String, Memoire)]) -> Vec<Vec<&(String, Memoire)>> {
    let masques: Vec<u32> = if cartes.len() <= ENSEMBLES {
        (1..1u32 << cartes.len()).collect()
    } else {
        (0..cartes.len().min(31))
            .map(|rang| 1 << rang)
            .chain([u32::MAX])
            .collect()
    };
    let dedans = |masque: u32, rang: usize| masque == u32::MAX || (rang < 31 && masque & (1 << rang) != 0);
    masques
        .into_iter()
        .map(|masque| {
            let gardees = cartes.iter().enumerate().filter(|(rang, _)| dedans(masque, *rang));
            gardees.map(|(_, carte)| carte).collect()
        })
        .collect()
}

fn identifiants(groupe: &[&(String, Memoire)]) -> Vec<String> {
    groupe.iter().map(|(id, _)| id.clone()).collect()
}

/// Un modèle dont l'en-tête ne dit rien : les cartes qui tiennent au moins ses fichiers.
fn par_la_taille(modele: &str, cartes: &[(String, Memoire)]) -> Option<Groupes> {
    let octets: u64 = moodix_models::gguf::morceaux(Path::new(modele))
        .iter()
        .filter_map(|morceau| std::fs::metadata(morceau).ok())
        .map(|infos| infos.len())
        .sum();
    let tient =
        |groupe: &Vec<&(String, Memoire)>| groupe.iter().map(|(_, carte)| carte.libre).sum::<f64>() >= octets as f64;
    (octets > 0).then(|| {
        let groupes = ensembles(cartes).into_iter().filter(tient);
        groupes.map(|groupe| identifiants(&groupe)).collect()
    })
}

impl Moteur {
    /// Un modèle va s'ouvrir : ses cartes se choisissent sur la mémoire de maintenant.
    pub(super) fn recompter_les_cartes(&self) {
        self.suffisants
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
        let mut vues = self.en_vue.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        vues.values_mut().for_each(|vue| vue.decidee = false);
    }

    /// Les groupes de `cartes` (identifiant, mémoire telle qu'elle était à la dernière ouverture) qui suffisent ; rien :
    /// personne ne peut le dire. Décidé une fois par réglage et par lancement : la réponse ne change pas sous un modèle qui
    /// tourne.
    pub fn cartes_qui_suffisent(&self, config: &ConfigLlm, cartes: &[(String, Memoire)]) -> Option<Groupes> {
        let octets = |chemin: &str| std::fs::metadata(chemin).map_or(0, |infos| infos.len());
        let cle = json!([
            config,
            octets(&config.model_path),
            octets(&config.projector_path),
            cartes
                .iter()
                .map(|(id, carte)| (id, carte.totale, carte.libre))
                .collect::<Vec<_>>()
        ])
        .to_string();
        let deja = || {
            self.suffisants
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
        };
        if let Some(groupes) = deja().get(&cle) {
            return groupes.clone();
        }
        let groupes = self
            .compter(config, cartes)
            .or_else(|| par_la_taille(&config.model_path, cartes));
        deja().insert(cle, groupes.clone());
        groupes
    }

    fn compter(&self, config: &ConfigLlm, cartes: &[(String, Memoire)]) -> Option<Groupes> {
        let modele = moodix_models::gguf::morceaux(Path::new(&config.model_path))
            .into_iter()
            .next()?;
        let disposition = moodix_models::gguf::disposition(&modele, moodix_models::gguf::LIMITE_DISPOSITION)?;
        let nom = modele.to_string_lossy();
        let mut mesures = Mesures::default();
        for genre in [TypeContexte::F16, TypeContexte::Q8_0, TypeContexte::Q4_0] {
            let connue = (1..=cartes.len()).find_map(|cartes| {
                self.options.sondes.mesure_connue(&AMesurer {
                    moteur: Path::new(&config.engine_path),
                    modele: &nom,
                    contexte: config.context_size,
                    places: 1,
                    genre,
                    remplacement: "",
                    table: false,
                    cartes,
                })
            });
            mesures.poser(genre, connue);
        }
        let mesures = mesures.completees(&disposition, f64::from(config.context_size));
        let blocs = disposition
            .metadonnees
            .get(&format!("{}.block_count", disposition.architecture))
            .and_then(Value::as_u64)
            .and_then(|blocs| u32::try_from(blocs).ok());
        let compte = Some(disposition).filter(|disposition| moodix_models::moe::parties(disposition).is_some());
        let lancement = Lancement {
            carte: None,
            carte_libre: None,
            ram: (self.options.lire_memoire)(),
            contexte: config.context_size,
            projecteur: std::fs::metadata(&config.projector_path).map_or(0.0, |infos| infos.len() as f64),
            couches_gpu: super::TOUTES_LES_COUCHES,
            essai: 0,
            plusieurs: false,
            tete: 0.0,
            dense: compte.is_none().then_some(Dense { ajuste: true, blocs }),
            savoir: Savoir {
                cache: true,
                reserve: true,
                allege: true,
            },
            mesures,
            conversation: config.options.kv_cache.genre(),
        };
        let part = self.part_d_une_carte(&reglage(&Demande::depuis(config)), cartes, |siennes| {
            profils::dehors(compte.as_ref(), siennes, &lancement)
        });
        let suffit = |groupe: &Vec<&(String, Memoire)>| {
            let siennes: Vec<Memoire> = groupe.iter().map(|(_, carte)| *carte).collect();
            profils::suffisent(compte.as_ref(), &siennes, &lancement, part)
        };
        let groupes = ensembles(cartes).into_iter().filter(suffit);
        Some(groupes.map(|groupe| identifiants(&groupe)).collect())
    }

    /// La part de ses experts qu'une carte seule peut laisser en mémoire vive et garder ce modèle : la règle, ou ce que cet
    /// ordinateur a mesuré. `dehors` : ce qui en reste hors de ces cartes, vides.
    fn part_d_une_carte(
        &self,
        reglage: &str,
        cartes: &[(String, Memoire)],
        dehors: impl Fn(&[Memoire]) -> Option<f64>,
    ) -> f64 {
        let creation = self.creation_en_cours();
        let vues = &mut *self.en_vue.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let avant = vues.remove(reglage);
        let toutes: Vec<Memoire> = cartes.iter().map(|(_, carte)| *carte).collect();
        let seules = toutes.iter().filter_map(|carte| dehors(&[*carte]));
        let (Some(une), Some(plusieurs)) = (seules.min_by(f64::total_cmp), dehors(&toutes)) else {
            return PART_SEULE;
        };
        if cartes.len() < 2 || !PART_A_MESURER.contains(&une) || plusieurs >= une {
            return PART_SEULE;
        }
        let presentes: Vec<_> = cartes.iter().map(|(id, carte)| (id, carte.totale)).collect();
        let cle = json!([reglage, presentes]).to_string();
        let regle = if une <= PART_SEULE { Voie::Une } else { Voie::Plusieurs };
        // Rien ne change sous un modèle ouvert, ni sous une création : le modèle qui s'ouvre à côté d'elle garde les cartes
        // sur lesquelles elle compte.
        let part = self.options.parts.lire(&cle);
        let voie = match avant.filter(|avant| avant.cle == cle && (creation || avant.decidee)) {
            Some(avant) => avant.voie,
            None if creation => part.acquise(regle),
            None => part.voie(regle),
        };
        vues.insert(
            reglage.to_string(),
            EnVue {
                cle,
                regle,
                voie,
                une,
                plusieurs,
                decidee: true,
            },
        );
        match voie {
            Voie::Une => PART_SEULE.max(une),
            Voie::Plusieurs => *PART_A_MESURER.start(),
        }
    }

    pub(super) fn creation_en_cours(&self) -> bool {
        self.options.creation.as_ref().is_some_and(|creation| creation())
    }

    fn vue(&self, reglage: &str) -> Option<EnVue> {
        let vues = self.en_vue.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        vues.get(reglage).cloned()
    }

    /// Change ce qui est su de ce modèle, et écrit dans le journal ce qui en est dit.
    fn noter_la_part(&self, cle: &str, changer: impl FnOnce(&mut Part) -> Option<String>) {
        let mut dit = None;
        self.options.parts.changer(cle, |part| dit = changer(part));
        if let Some(dit) = dit {
            self.ecrire(&dit);
        }
    }

    /// Ce modèle s'ouvre sur tant de cartes : est-ce pour essayer l'autre façon ?
    pub(super) fn ouvrir_l_essai(&self, reglage: &str, cartes: usize) {
        if let Some(vue) = self.vue(reglage).filter(|vue| (vue.voie == Voie::Une) == (cartes == 1)) {
            self.noter_la_part(&vue.cle, |part| part.ouvrir(vue.regle, vue.voie));
        }
    }

    /// Il ne s'est pas ouvert : si c'était un essai, il n'y en aura pas d'autre.
    pub(super) fn rater_l_essai(&self, reglage: &str) {
        if let Some(vue) = self.vue(reglage) {
            self.noter_la_part(&vue.cle, |part| {
                part.essaie(vue.regle, vue.voie).then(|| part.renoncer(vue.regle))
            });
        }
    }

    /// Les réponses de cette ouverture diront-elles la vitesse d'une façon ? `cartes` : celles qui lui sont données ; seulement
    /// si le modèle y est placé comme sur des cartes vides.
    pub(super) fn mesuree(&self, reglage: &str, cartes: usize, placement: &Placement) -> Option<Mesuree> {
        let vue = self.vue(reglage)?;
        let (voie, attendu) = match cartes {
            0 => return None,
            1 => (Voie::Une, vue.une),
            _ => (Voie::Plusieurs, vue.plusieurs),
        };
        let pareil = placement.cartes.is_none() && (placement.dehors()? - attendu).abs() <= ECART;
        pareil.then_some(Mesuree {
            vue,
            voie,
            commencee: false,
            creation: false,
        })
    }

    /// Une réponse finie de cette ouverture, qui compte.
    pub(super) fn mesurer(&self, mesuree: &Mesuree, passage: [f64; 4]) {
        self.noter_la_part(&mesuree.vue.cle, |part| {
            part.noter(mesuree.vue.regle, mesuree.voie, !mesuree.commencee, passage)
        });
    }
}

impl Mesuree {
    /// L'ouverture telle qu'elle était avant cette réponse, si elle compte : assez longue, et sans création à son début ni
    /// à sa fin.
    pub(super) fn avec(&mut self, passage: &[f64; 4], creation: bool) -> Option<Mesuree> {
        (compte(passage) && !creation && !self.creation).then(|| {
            let avant = self.clone();
            self.commencee = true;
            avant
        })
    }
}
