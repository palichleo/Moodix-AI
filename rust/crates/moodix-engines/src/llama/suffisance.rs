//! Les cartes qui suffisent au modèle de chat réglé, seules ou ensemble (`profils::suffisent`) : c'est là que le choix
//! automatique des cartes le met (`moodix_machine::cartes`). Compté d'après ce que son moteur en a déjà dit, sinon
//! d'après son fichier : rien n'est lancé.

use std::path::Path;

use moodix_models::besoin::Mesures;
use moodix_models::moe::TypeContexte;
use moodix_models::placement::{Memoire, Savoir};
use moodix_models::profils::{self, Dense, Lancement};
use serde_json::{Value, json};

use super::Moteur;
use super::choix::AMesurer;
use crate::reglages::ConfigLlm;

/// Au-delà, seules chaque carte et toutes ensemble sont comptées.
const ENSEMBLES: usize = 5;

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
        let suffit = |groupe: &Vec<&(String, Memoire)>| {
            let siennes: Vec<Memoire> = groupe.iter().map(|(_, carte)| *carte).collect();
            profils::suffisent(compte.as_ref(), &siennes, &lancement)
        };
        let groupes = ensembles(cartes).into_iter().filter(suffit);
        Some(groupes.map(|groupe| identifiants(&groupe)).collect())
    }
}
