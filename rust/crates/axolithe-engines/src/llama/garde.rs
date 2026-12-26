//! Un petit fichier des données où le moteur garde ce qu'il a appris, d'un lancement à l'autre. Le plus ancien laisse sa
//! place ; un fichier absent ou abîmé : rien n'est su, tout se réapprend.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

/// Ce qui est gardé au plus.
pub const GARDES: usize = 200;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Fiche<T> {
    /// Sa dernière fois, en secondes.
    #[serde(default)]
    vu: u64,
    #[serde(flatten)]
    valeur: T,
}

/// Ce que cet Axolithe sait, et le fichier qui le garde (rien : la dictée, la voix, un essai).
pub struct Garde<T> {
    fichier: Option<PathBuf>,
    connus: Mutex<BTreeMap<String, Fiche<T>>>,
}

impl<T: Clone + Default + PartialEq + Serialize + DeserializeOwned> Garde<T> {
    pub fn new(fichier: Option<PathBuf>) -> Self {
        let connus = fichier
            .as_ref()
            .and_then(|fichier| std::fs::read(fichier).ok())
            .and_then(|octets| serde_json::from_slice(&octets).ok())
            .unwrap_or_default();
        Garde {
            fichier,
            connus: Mutex::new(connus),
        }
    }

    fn verrou(&self) -> MutexGuard<'_, BTreeMap<String, Fiche<T>>> {
        self.connus.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn lire(&self, cle: &str) -> T {
        self.verrou()
            .get(cle)
            .map(|fiche| fiche.valeur.clone())
            .unwrap_or_default()
    }

    /// Tout ce qui est su, avec sa dernière fois.
    pub fn toutes(&self) -> Vec<(u64, T)> {
        self.verrou()
            .values()
            .map(|fiche| (fiche.vu, fiche.valeur.clone()))
            .collect()
    }

    /// Change ce qui est su de `cle`, et l'écrit. Un disque plein ne coûte rien d'autre : cela se réapprendra.
    pub fn changer(&self, cle: &str, changer: impl FnOnce(&mut T)) {
        let mut connus = self.verrou();
        let fiche = connus.entry(cle.to_string()).or_default();
        let avant = fiche.valeur.clone();
        changer(&mut fiche.valeur);
        if fiche.valeur == avant {
            return;
        }
        fiche.vu = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |depuis| depuis.as_secs());
        while connus.len() > GARDES {
            let ancien = connus
                .iter()
                .min_by_key(|(autre, fiche)| (autre.as_str() == cle, fiche.vu))
                .map(|(cle, _)| cle.clone());
            ancien.and_then(|cle| connus.remove(&cle));
        }
        let Some(fichier) = &self.fichier else { return };
        let ecrit = serde_json::to_vec_pretty(&*connus)
            .map_err(std::io::Error::from)
            .and_then(|octets| axolithe_core::fichiers::ecrire_entier(fichier, &octets));
        if let Err(erreur) = ecrit {
            tracing::warn!("{} non gardé : {erreur}", fichier.display());
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
    struct Nombre {
        nombre: u32,
    }

    #[test]
    fn ce_qui_est_su_se_garde_et_les_plus_anciens_laissent_la_place() {
        let dossier = tempfile::tempdir().unwrap();
        let fichier = dossier.path().join("garde.json");
        let garde = |fichier: &PathBuf| Garde::<Nombre>::new(Some(fichier.clone()));
        garde(&fichier).changer("a", |su| su.nombre = 3);
        assert_eq!(garde(&fichier).lire("a").nombre, 3);
        assert_eq!(garde(&fichier).lire("b"), Nombre::default());
        std::fs::write(&fichier, b"{").unwrap();
        let neuve = garde(&fichier);
        assert_eq!(neuve.lire("a"), Nombre::default());
        for rang in 0..GARDES + 5 {
            neuve.changer(&format!("{rang}"), |su| su.nombre = 1);
        }
        assert_eq!(neuve.lire(&format!("{}", GARDES + 4)).nombre, 1);
        let gardes: BTreeMap<String, serde_json::Value> =
            serde_json::from_slice(&std::fs::read(&fichier).unwrap()).unwrap();
        assert_eq!(gardes.len(), GARDES);
    }
}
